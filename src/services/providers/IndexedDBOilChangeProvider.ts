import { liveQuery } from 'dexie';
import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import type { IOilChangeProvider, OilChangeData, OilChangeUpdateData } from './types';
import localDb, {
  oilChangesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable,
  type LocalOilChange,
} from '../localDb';
import type { OilChange } from '../../types';

const stableId = () => crypto.randomUUID();
function localVehicleId(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== value) throw new Error('Invalid local Vehicle ID for legacy Oil Change.');
  return id;
}
function localRecordId(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== value) throw new Error('Invalid legacy Oil Change ID.');
  return id;
}
function requireNumericOilChangeKey(key: number | string | Date | ArrayBuffer | readonly (string | number)[]): number {
  if (typeof key !== 'number' || !Number.isSafeInteger(key) || key <= 0) {
    throw new Error('Dexie returned a non-numeric key for a legacy Oil Change.');
  }
  return key;
}
function remoteId(userId: string) {
  // Numeric Dexie IDs are device-local; never derive a global Firestore ID from them.
  return `legacy_${userId}_oilChange_${crypto.randomUUID()}`;
}
function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Legacy Oil Change revision is invalid.');
  return value;
}
function nextRevision(value: number): number {
  if (value >= Number.MAX_SAFE_INTEGER) throw new Error('Legacy Oil Change revision cannot be incremented safely.');
  return value + 1;
}
function validateOilChangeFields(data: { date?: Date; odometer?: number; notes?: string }): void {
  if (data.date !== undefined && (!(data.date instanceof Date) || !Number.isFinite(data.date.getTime()))) {
    throw new Error('Legacy Oil Change date must be valid.');
  }
  if (data.odometer !== undefined &&
      (!Number.isSafeInteger(data.odometer) || data.odometer < 0 || data.odometer > 10_000_000)) {
    throw new Error('Legacy Oil Change odometer must be a non-negative safe integer.');
  }
  if (data.notes !== undefined && typeof data.notes !== 'string') {
    throw new Error('Legacy Oil Change notes must be a string.');
  }
}

export class IndexedDBOilChangeProvider implements IOilChangeProvider {
  constructor(private readonly userId = 'local') {}

  getOilChanges(onUpdate: (data: OilChange[]) => void, vehicleId?: string): () => void {
    const subscription = liveQuery(async () => {
      const rows = (await oilChangesTable.toArray())
        .filter((row) => (row.userId ?? 'local') === this.userId);
      return rows
        .filter((row) => !vehicleId || row.vehicleId === localVehicleId(vehicleId))
        .sort((a, b) => b.date.getTime() - a.date.getTime())
        .map((record) => {
          const { syncRevision: _syncRevision, ...row } = record;
          void _syncRevision;
          return {
            ...row,
            id: String(row.id),
            vehicleId: String(row.vehicleId),
            userId: row.userId ?? 'local',
          } as OilChange;
        });
    }).subscribe({
      next: onUpdate,
      error: (error) => { console.error('Error observing legacy Oil Changes:', error); onUpdate([]); },
    });
    return () => subscription.unsubscribe();
  }

  private async parentDependency(vehicleId: number, allowDeleting = false) {
    const vehicle = await vehiclesTable.get(vehicleId);
    if (!vehicle || (vehicle.userId ?? 'local') !== this.userId) {
      throw new Error('Legacy Oil Change parent Vehicle is missing or not owned by this account.');
    }
    if (!allowDeleting && vehicle.lifecycle === 'deleting') {
      throw new Error('Cannot mutate a legacy Oil Change while its Vehicle is deleting.');
    }
    const identity = await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals([this.userId, 'vehicle', String(vehicleId)]).first();
    if (!identity?.remoteId) throw new Error('Legacy Oil Change parent Vehicle has no remote identity.');
    const operations = await syncOutboxTable.where('userId').equals(this.userId)
      .filter((entry) => entry.entityType === 'vehicle' && entry.localId === String(vehicleId))
      .toArray();
    const pending = operations.filter((entry) => entry.status !== 'acknowledged');
    if (!allowDeleting && pending.some((entry) => entry.operationType === 'delete')) {
      throw new Error('Cannot mutate a legacy Oil Change while its Vehicle is pending deletion.');
    }
    return { remoteVehicleId: identity.remoteId, dependencies: pending.map((entry) => entry.operationId) };
  }

  private previousOperations(localId: string) {
    return syncOutboxTable.where('userId').equals(this.userId)
      .filter((entry) => entry.entityType === 'oilChange' && entry.localId === localId)
      .toArray();
  }

  private payload(record: LocalOilChange, vehicleId: string) {
    return {
      userId: this.userId, vehicleId, date: record.date,
      odometer: record.odometer, ...(record.notes !== undefined ? { notes: record.notes } : {}),
      createdAt: record.createdAt,
    };
  }

  async addOilChange(data: OilChangeData): Promise<void> {
    return withIndexedDbMutationLock(async () => {
      const vehicleId = localVehicleId(data.vehicleId);
      validateOilChangeFields(data);
      const now = new Date();
      const record: Omit<LocalOilChange, 'id'> = {
        ...data, vehicleId, userId: this.userId,
        ...(this.userId !== 'local' ? { syncRevision: 1 } : {}),
        createdAt: now,
      };
      if (this.userId === 'local') { await oilChangesTable.add(record); return; }
      await localDb.transaction('rw',
        [oilChangesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        async () => {
          const parent = await this.parentDependency(vehicleId);
          const id = requireNumericOilChangeKey(await oilChangesTable.add(record));
          const localId = String(id);
          const remote = remoteId(this.userId);
          await syncIdentityMapTable.add({
            userId: this.userId, entityType: 'oilChange', localId, remoteId: remote,
            createdAt: now, updatedAt: now,
          });
          await syncOutboxTable.add({
            operationId: stableId(), userId: this.userId, entityType: 'oilChange',
            localId, remoteId: remote, operationType: 'create',
            payload: this.payload({ ...record, id }, parent.remoteVehicleId),
            baseRevision: 0, dependsOnOperationIds: parent.dependencies,
            createdAt: now, status: 'pending', attemptCount: 0,
          });
        });
    });
  }

  async updateOilChange(oilChangeId: string, updates: OilChangeUpdateData): Promise<void> {
    return withIndexedDbMutationLock(async () => {
      const id = localRecordId(oilChangeId);
      if (this.userId === 'local') {
        const existing = await oilChangesTable.get(id);
        if (!existing || (existing.userId ?? 'local') !== this.userId) return;
        if ('vehicleId' in updates && String(updates.vehicleId ?? '') !== String(existing.vehicleId)) {
          throw new Error('Legacy Oil Change Vehicle reference is immutable during sync.');
        }
        const { vehicleId: _vehicleId, ...safeUpdates } = updates;
        void _vehicleId;
        await oilChangesTable.update(id, safeUpdates);
        return;
      }

      await localDb.transaction('rw',
        [oilChangesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        async () => {
          const existing = await oilChangesTable.get(id);
          if (!existing || existing.userId !== this.userId) return;
          if ('vehicleId' in updates && String(updates.vehicleId ?? '') !== String(existing.vehicleId)) {
            throw new Error('Legacy Oil Change Vehicle reference is immutable during sync.');
          }
          validateOilChangeFields(updates);
          const { vehicleId: _vehicleId, ...safeUpdates } = updates;
          void _vehicleId;
          const identity = await syncIdentityMapTable.where('[userId+entityType+localId]')
            .equals([this.userId, 'oilChange', String(id)]).first();
          if (!identity?.remoteId) throw new Error('Legacy Oil Change has no remote identity.');
          const parent = await this.parentDependency(existing.vehicleId);
          const previous = (await this.previousOperations(String(id)))
            .filter((entry) => entry.status !== 'acknowledged');
          const baseRevision = revision(existing.syncRevision ?? identity.remoteRevision ?? 0);
          const updated: LocalOilChange = {
            ...existing, ...safeUpdates, syncRevision: nextRevision(baseRevision),
          };
          await syncOutboxTable.add({
            operationId: stableId(), userId: this.userId, entityType: 'oilChange',
            localId: String(id), remoteId: identity.remoteId, operationType: 'update',
            payload: this.payload(updated, parent.remoteVehicleId),
            baseRevision,
            dependsOnOperationIds: Array.from(new Set([
              ...previous.map((entry) => entry.operationId), ...parent.dependencies,
            ])),
            createdAt: new Date(), status: 'pending', attemptCount: 0,
          });
          await oilChangesTable.put(updated);
        });
    });
  }

  async deleteOilChange(oilChangeId: string): Promise<void> {
    return withIndexedDbMutationLock(async () => {
      const id = localRecordId(oilChangeId);
      if (this.userId === 'local') {
        const row = await oilChangesTable.get(id);
        if (row && (row.userId ?? 'local') === this.userId) await oilChangesTable.delete(id);
        return;
      }
      await localDb.transaction('rw',
        [oilChangesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        async () => {
          const row = await oilChangesTable.get(id);
          if (!row || row.userId !== this.userId) return;
          const identity = await syncIdentityMapTable.where('[userId+entityType+localId]')
            .equals([this.userId, 'oilChange', String(id)]).first();
          if (!identity?.remoteId) throw new Error('Legacy Oil Change has no remote identity.');
          const parent = await this.parentDependency(row.vehicleId, true);
          const previous = (await this.previousOperations(String(id)))
            .filter((entry) => entry.status !== 'acknowledged');
          const baseRevision = revision(row.syncRevision ?? identity.remoteRevision ?? 0);
          await syncOutboxTable.add({
            operationId: stableId(), userId: this.userId, entityType: 'oilChange',
            localId: String(id), remoteId: identity.remoteId, operationType: 'delete',
            payload: { vehicleId: parent.remoteVehicleId }, baseRevision,
            dependsOnOperationIds: Array.from(new Set([
              ...previous.map((entry) => entry.operationId), ...parent.dependencies,
            ])),
            createdAt: new Date(), status: 'pending', attemptCount: 0,
          });
          await oilChangesTable.delete(id);
        });
    });
  }

  async getLastOilChange(vehicleId: string): Promise<OilChange | null> {
    const id = localVehicleId(vehicleId);
    const rows = await oilChangesTable.where('vehicleId').equals(id)
      .and((record) => (record.userId ?? 'local') === this.userId)
      .toArray();
    rows.sort((a, b) => b.date.getTime() - a.date.getTime());
    const row = rows[0];
    if (!row) return null;
    const { syncRevision: _syncRevision, ...record } = row;
    void _syncRevision;
    return {
      ...record,
      id: String(record.id),
      vehicleId: String(record.vehicleId),
      userId: record.userId ?? 'local',
    } as OilChange;
  }
}
