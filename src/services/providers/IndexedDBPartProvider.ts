import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import localDb, {
  partsTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  type LocalPart,
} from '../localDb';
import type { Part } from '../../types';

export type PartData = Omit<Part, 'id' | 'userId' | 'createdAt' | 'updatedAt'>;
export type PartUpdateData = Partial<PartData>;

function stableId(): string {
  return crypto.randomUUID();
}

function parseVehicleId(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== value) {
    throw new Error(`Invalid local Vehicle ID for Part: ${value}`);
  }
  return id;
}

function validRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Part has an invalid local sync revision.');
  }
  return value;
}

export class IndexedDBPartProvider {
  constructor(private readonly userId = 'local') {}

  private async getVehicleDependency(vehicleId?: string, allowDeleting = false): Promise<{
    remoteVehicleId?: string;
    dependsOnOperationIds: string[];
  }> {
    if (!vehicleId) return { dependsOnOperationIds: [] };
    const localVehicleId = parseVehicleId(vehicleId);
    const vehicle = await vehiclesTable.get(localVehicleId);
    if (!vehicle || (vehicle.userId ?? 'local') !== this.userId) {
      throw new Error('A vehicle-scoped Part must reference a Vehicle owned by this account.');
    }
    if (vehicle.lifecycle === 'deleting' && !allowDeleting) {
      throw new Error('Cannot create or update a Part while its Vehicle is deleting.');
    }
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([this.userId, 'vehicle', String(localVehicleId)])
      .first();
    if (!identity?.remoteId) {
      throw new Error('Part parent Vehicle has no persisted remote identity.');
    }
    const operations = await syncOutboxTable
      .where('[userId+entityType+localId+sequence]')
      .between(
        [this.userId, 'vehicle', String(localVehicleId), 0],
        [this.userId, 'vehicle', String(localVehicleId), Number.MAX_SAFE_INTEGER],
      )
      .toArray();
    const pending = operations.filter((entry) => entry.status !== 'acknowledged');
    if (!allowDeleting && pending.some((entry) => entry.operationType === 'delete')) {
      throw new Error('Cannot create or update a Part while its Vehicle is pending deletion.');
    }
    return {
      remoteVehicleId: identity.remoteId,
      dependsOnOperationIds: pending.map((entry) => entry.operationId),
    };
  }

  private async getPreviousPartOperations(localId: string) {
    return syncOutboxTable
      .where('[userId+entityType+localId+sequence]')
      .between(
        [this.userId, 'part', localId, 0],
        [this.userId, 'part', localId, Number.MAX_SAFE_INTEGER],
      )
      .toArray();
  }

  private buildPayload(part: LocalPart, remoteVehicleId?: string): Record<string, unknown> {
    return {
      userId: this.userId,
      ...(remoteVehicleId ? { vehicleId: remoteVehicleId } : {}),
      name: part.name,
      ...(part.partNumber !== undefined ? { partNumber: part.partNumber } : {}),
      quantity: part.quantity,
      ...(part.minQuantity !== undefined ? { minQuantity: part.minQuantity } : {}),
      ...(part.purchaseDate !== undefined ? { purchaseDate: part.purchaseDate } : {}),
      ...(part.cost !== undefined ? { cost: part.cost } : {}),
      ...(part.notes !== undefined ? { notes: part.notes } : {}),
      createdAt: part.createdAt,
      updatedAt: part.updatedAt,
    };
  }

  async addPart(data: PartData): Promise<string> {
    return withIndexedDbMutationLock(async () => {
      const now = new Date();
      const localId = stableId();
      const part: LocalPart = {
        ...data,
        id: localId,
        userId: this.userId,
        syncRevision: this.userId === 'local' ? undefined : 1,
        createdAt: now,
        updatedAt: now,
      };
      if (!Number.isFinite(part.quantity) || part.quantity < 0) {
        throw new Error('Part quantity must be a non-negative finite number.');
      }

      if (this.userId === 'local') {
        await partsTable.add(part);
        return localId;
      }

      await localDb.transaction(
        'rw',
        [partsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        async () => {
          const dependency = await this.getVehicleDependency(part.vehicleId);
          await partsTable.add(part);
          await syncIdentityMapTable.add({
            userId: this.userId,
            entityType: 'part',
            localId,
            remoteId: localId,
            remoteRevision: 1,
            createdAt: now,
            updatedAt: now,
          });
          await syncOutboxTable.add({
            operationId: stableId(),
            userId: this.userId,
            entityType: 'part',
            localId,
            remoteId: localId,
            operationType: 'create',
            payload: this.buildPayload(part, dependency.remoteVehicleId),
            baseRevision: 0,
            dependsOnOperationIds: dependency.dependsOnOperationIds,
            createdAt: now,
            status: 'pending',
            attemptCount: 0,
          });
        },
      );
      return localId;
    });
  }

  private async queueUpdate(localId: string, updates: PartUpdateData): Promise<void> {
    const existing = await partsTable.get(localId);
    if (!existing || (existing.userId ?? 'local') !== this.userId) return;
    if (updates.vehicleId !== undefined &&
        String(updates.vehicleId ?? '') !== String(existing.vehicleId ?? '')) {
      throw new Error('A Part cannot be moved to a different Vehicle during sync.');
    }
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([this.userId, 'part', localId])
      .first();
    if (!identity?.remoteId) {
      throw new Error(`Part ${localId} has no remote identity; refusing an unsafe update.`);
    }
    const dependency = await this.getVehicleDependency(existing.vehicleId);
    const previous = await this.getPreviousPartOperations(localId);
    const pending = previous.filter((entry) => entry.status !== 'acknowledged');
    const baseRevision = validRevision(existing.syncRevision ?? identity.remoteRevision ?? 0);
    const updated: LocalPart = {
      ...existing,
      ...updates,
      userId: this.userId,
      syncRevision: baseRevision + 1,
      updatedAt: new Date(),
    };
    if (!Number.isFinite(updated.quantity) || updated.quantity < 0) {
      throw new Error('Part quantity must be a non-negative finite number.');
    }
    await syncOutboxTable.add({
      operationId: stableId(),
      userId: this.userId,
      entityType: 'part',
      localId,
      remoteId: identity.remoteId,
      operationType: 'update',
      payload: this.buildPayload(updated, dependency.remoteVehicleId),
      baseRevision,
      dependsOnOperationIds: Array.from(new Set([
        ...pending.map((entry) => entry.operationId),
        ...dependency.dependsOnOperationIds,
      ])),
      createdAt: updated.updatedAt,
      status: 'pending',
      attemptCount: 0,
    });
    await partsTable.put(updated);
  }

  async updatePart(localId: string, updates: PartUpdateData): Promise<void> {
    return withIndexedDbMutationLock(async () => {
      if (this.userId === 'local') {
        const existing = await partsTable.get(localId);
        if (existing && (existing.userId ?? 'local') === this.userId) {
          await partsTable.update(localId, { ...updates, updatedAt: new Date() });
        }
        return;
      }
      await localDb.transaction(
        'rw',
        [partsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        () => this.queueUpdate(localId, updates),
      );
    });
  }

  async adjustPartQuantity(localId: string, delta: number): Promise<void> {
    return withIndexedDbMutationLock(async () => {
      if (!Number.isFinite(delta)) throw new Error('Part quantity adjustment must be finite.');
      const existing = await partsTable.get(localId);
      if (!existing || (existing.userId ?? 'local') !== this.userId) return;
      const quantity = Math.max(0, existing.quantity + delta);
      if (this.userId === 'local') {
        await partsTable.update(localId, { quantity, updatedAt: new Date() });
        return;
      }
      await localDb.transaction(
        'rw',
        [partsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        () => this.queueUpdate(localId, { quantity }),
      );
    });
  }

  async deletePart(localId: string): Promise<void> {
    return withIndexedDbMutationLock(async () => {
      if (this.userId === 'local') {
        const existing = await partsTable.get(localId);
        if (existing && (existing.userId ?? 'local') === this.userId) {
          await partsTable.delete(localId);
        }
        return;
      }

      await localDb.transaction(
        'rw',
        [partsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        async () => {
          const existing = await partsTable.get(localId);
          if (!existing || existing.userId !== this.userId) return;
          const identity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'part', localId])
            .first();
          if (!identity?.remoteId) {
            throw new Error(`Part ${localId} has no remote identity; refusing an unsafe delete.`);
          }
          const dependency = await this.getVehicleDependency(existing.vehicleId, true);
          const previous = await this.getPreviousPartOperations(localId);
          const pending = previous.filter((entry) => entry.status !== 'acknowledged');
          const baseRevision = validRevision(existing.syncRevision ?? identity.remoteRevision ?? 0);
          await syncOutboxTable.add({
            operationId: stableId(),
            userId: this.userId,
            entityType: 'part',
            localId,
            remoteId: identity.remoteId,
            operationType: 'delete',
            payload: dependency.remoteVehicleId
              ? { vehicleId: dependency.remoteVehicleId }
              : {},
            baseRevision,
            dependsOnOperationIds: Array.from(new Set([
              ...pending.map((entry) => entry.operationId),
              ...dependency.dependsOnOperationIds,
            ])),
            createdAt: new Date(),
            status: 'pending',
            attemptCount: 0,
          });
          await partsTable.delete(localId);
        },
      );
    });
  }
}
