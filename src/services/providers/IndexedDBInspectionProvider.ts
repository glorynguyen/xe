import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import { liveQuery } from 'dexie';
import { InspectionChecklistState, InspectionLog } from '../../types';
import localDb, {
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  LocalInspectionChecklistState,
  LocalInspectionLog,
  syncIdentityMapTable,
  syncOutboxTable,
  vehiclesTable,
} from '../localDb';
import { IInspectionProvider, InspectionLogData } from './types';

function createStableId(): string {
  return crypto.randomUUID();
}

function parseLocalVehicleId(vehicleId: string): number {
  const id = Number(vehicleId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid inspection Vehicle ID: ${vehicleId}`);
  }
  return id;
}

export class IndexedDBInspectionProvider implements IInspectionProvider {
  constructor(private readonly userId = 'local') {}

  public getChecklistState(
    vehicleId: string,
    onUpdate: (state: InspectionChecklistState | null) => void,
  ): () => void {
    const subscription = liveQuery(async () => {
      const state = await inspectionChecklistStatesTable.where('vehicleId').equals(vehicleId).first();
      return state && (state.userId ?? 'local') === this.userId ? state : undefined;
    }).subscribe({
      next: (localState) => onUpdate(localState ? this.mapToChecklistState(localState) : null),
      error: (error) => {
        console.error('Error observing local inspection checklist state:', error);
        onUpdate(null);
      },
    });
    return () => subscription.unsubscribe();
  }

  private async getRemoteVehicleReference(
    localVehicleId: string,
  ): Promise<{ remoteVehicleId: string; dependencies: string[] }> {
    const numericId = parseLocalVehicleId(localVehicleId);
    const vehicle = await vehiclesTable.get(numericId);
    if (!vehicle || (vehicle.userId ?? 'local') !== this.userId) {
      throw new Error('The inspection must reference a Vehicle owned by this account.');
    }

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([this.userId, 'vehicle', String(numericId)])
      .first();
    if (!identity?.remoteId) {
      throw new Error(
        `Vehicle ${localVehicleId} has no remote identity; refusing to enqueue an Inspection mutation.`,
      );
    }

    const operations = await syncOutboxTable
      .where('entityType')
      .equals('vehicle')
      .filter((operation) => operation.userId === this.userId && operation.localId === String(numericId))
      .toArray();
    const pending = operations.filter((operation) => operation.status !== 'acknowledged');
    if (pending.some((operation) => operation.operationType === 'delete')) {
      throw new Error('Cannot write Inspection data for a Vehicle pending deletion.');
    }
    return {
      remoteVehicleId: identity.remoteId,
      dependencies: pending.map((operation) => operation.operationId),
    };
  }

  public async saveChecklistState(
    vehicleId: string,
    checkedItems: Record<string, boolean>,
  ): Promise<void> { return withIndexedDbMutationLock(async () => {
    let now = new Date();
    const localState: LocalInspectionChecklistState = {
      vehicleId,
      userId: this.userId,
      checkedItems,
      updatedAt: now,
    };

    if (this.userId === 'local') {
      await inspectionChecklistStatesTable.put(localState);
      return;
    }

    await localDb.transaction(
      'rw',
      [vehiclesTable, inspectionChecklistStatesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const reference = await this.getRemoteVehicleReference(vehicleId);
        const existing = await inspectionChecklistStatesTable.where('vehicleId').equals(vehicleId).first();
        if (existing && (existing.userId ?? 'local') !== this.userId) {
          throw new Error('Inspection checklist state belongs to another account.');
        }

        const remoteId = `${this.userId}_${reference.remoteVehicleId}`;
        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'inspectionChecklistState', vehicleId])
          .first();
        if (identity && identity.remoteId !== remoteId) {
          throw new Error('Inspection checklist state has a conflicting remote identity.');
        }
        const hadRemoteIdentity = Boolean(identity);
        const previousOperations = await syncOutboxTable
          .where('entityType')
          .equals('inspectionChecklistState')
          .filter((operation) => operation.userId === this.userId && operation.localId === vehicleId)
          .toArray();
        const latestOperationAt = previousOperations.reduce(
          (latest, operation) => Math.max(latest, operation.createdAt.getTime()),
          0,
        );
        const previousWatermark = Math.max(
          identity?.remoteRevision ?? 0,
          identity?.updatedAt.getTime() ?? 0,
          latestOperationAt,
        );
        if (now.getTime() <= previousWatermark) {
          now = new Date(previousWatermark + 1);
          localState.updatedAt = now;
        }
        if (!identity) {
          await syncIdentityMapTable.add({
            userId: this.userId,
            entityType: 'inspectionChecklistState',
            localId: vehicleId,
            remoteId,
            remoteDeleted: false,
            remoteSource: 'canonical',
            createdAt: now,
            updatedAt: now,
          });
        } else {
          // A new local save after a prior delete is a deliberate resurrection.
          // Clear the local tombstone before enqueueing the ordered upsert.
          await syncIdentityMapTable.update(identity.id!, {
            remoteDeleted: false,
            remoteSource: 'canonical',
            updatedAt: now,
          });
        }

        const dependencies = Array.from(
          new Set([
            ...reference.dependencies,
            ...previousOperations
              .filter((operation) => operation.status !== 'acknowledged')
              .map((operation) => operation.operationId),
          ]),
        );

        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'inspectionChecklistState',
          localId: vehicleId,
          remoteId,
          operationType: existing && hadRemoteIdentity ? 'update' : 'create',
          payload: {
            userId: this.userId,
            vehicleId: reference.remoteVehicleId,
            checkedItems,
            updatedAt: now,
          },
          dependsOnOperationIds: dependencies,
          createdAt: now,
          status: 'pending',
          attemptCount: 0,
        });
        await inspectionChecklistStatesTable.put(localState);
      },
    );
  
}); }

  public async clearChecklistState(vehicleId: string): Promise<void> { return withIndexedDbMutationLock(async () => {
    if (this.userId === 'local') {
      const existing = await inspectionChecklistStatesTable.where('vehicleId').equals(vehicleId).first();
      if (existing && (existing.userId ?? 'local') === this.userId) {
        await inspectionChecklistStatesTable.where('vehicleId').equals(vehicleId).delete();
      }
      return;
    }

    await localDb.transaction(
      'rw',
      [vehiclesTable, inspectionChecklistStatesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const existing = await inspectionChecklistStatesTable.where('vehicleId').equals(vehicleId).first();
        if (!existing || (existing.userId ?? 'local') !== this.userId) return;
        const reference = await this.getRemoteVehicleReference(vehicleId);
        const expectedRemoteId = `${this.userId}_${reference.remoteVehicleId}`;
        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'inspectionChecklistState', vehicleId])
          .first();
        if (identity && identity.remoteId !== expectedRemoteId) {
          throw new Error('Inspection checklist state has a conflicting remote identity.');
        }
        const previousWatermark = Math.max(
          identity?.remoteRevision ?? 0,
          identity?.updatedAt.getTime() ?? 0,
        );
        const tombstoneAt = new Date(Math.max(Date.now(), previousWatermark + 1));
        // The remote delete uses operation.createdAt as its timestamp. Keep the
        // local intent watermark strictly earlier so its own cloud tombstone can
        // be materialized after acknowledgement.
        const deleteOperationAt = new Date(tombstoneAt.getTime() + 1);
        if (!identity) {
          await syncIdentityMapTable.add({
            userId: this.userId,
            entityType: 'inspectionChecklistState',
            localId: vehicleId,
            remoteId: expectedRemoteId,
            remoteDeleted: true,
            remoteSource: 'canonical',
            createdAt: tombstoneAt,
            updatedAt: tombstoneAt,
          });
        } else {
          await syncIdentityMapTable.update(identity.id!, {
            remoteDeleted: true,
            remoteSource: 'canonical',
            updatedAt: tombstoneAt,
          });
        }
        const previousOperations = await syncOutboxTable
          .where('entityType')
          .equals('inspectionChecklistState')
          .filter((operation) => operation.userId === this.userId && operation.localId === vehicleId)
          .toArray();
        const dependencies = Array.from(
          new Set([
            ...reference.dependencies,
            ...previousOperations
              .filter((operation) => operation.status !== 'acknowledged')
              .map((operation) => operation.operationId),
          ]),
        );
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'inspectionChecklistState',
          localId: vehicleId,
          remoteId: expectedRemoteId,
          operationType: 'delete',
          payload: { vehicleId: reference.remoteVehicleId },
          dependsOnOperationIds: dependencies,
          createdAt: deleteOperationAt,
          status: 'pending',
          attemptCount: 0,
        });
        await inspectionChecklistStatesTable.where('vehicleId').equals(vehicleId).delete();
      },
    );
  
}); }

  public getInspectionLogs(onUpdate: (logs: InspectionLog[]) => void): () => void {
    const subscription = liveQuery(() =>
      inspectionLogsTable.orderBy('date').reverse().toArray().then((logs) =>
        logs.filter((log) => (log.userId ?? 'local') === this.userId),
      ),
    ).subscribe({
      next: (localLogs) => onUpdate(localLogs.map(this.mapToInspectionLog)),
      error: (error) => {
        console.error('Error observing local inspection logs:', error);
        onUpdate([]);
      },
    });
    return () => subscription.unsubscribe();
  }

  public async addInspectionLog(log: InspectionLogData): Promise<void> { return withIndexedDbMutationLock(async () => {
    const localLog: LocalInspectionLog = {
      id: log.id,
      userId: this.userId,
      vehicleId: log.vehicleId,
      vehicleName: log.vehicleName,
      date: log.date,
      itemCount: log.itemCount,
      totalItems: log.totalItems,
    };

    if (this.userId === 'local') {
      await inspectionLogsTable.add(localLog);
      return;
    }

    await localDb.transaction(
      'rw',
      [vehiclesTable, inspectionLogsTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const reference = await this.getRemoteVehicleReference(log.vehicleId);
        const existing = await inspectionLogsTable.get(log.id);
        if (existing) {
          throw new Error(`Inspection log ${log.id} already exists locally.`);
        }
        const now = new Date();
        await syncIdentityMapTable.add({
          userId: this.userId,
          entityType: 'inspectionLog',
          localId: log.id,
          remoteId: log.id,
          createdAt: now,
          updatedAt: now,
        });
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'inspectionLog',
          localId: log.id,
          remoteId: log.id,
          operationType: 'create',
          payload: {
            userId: this.userId,
            vehicleId: reference.remoteVehicleId,
            vehicleName: log.vehicleName,
            date: log.date,
            itemCount: log.itemCount,
            totalItems: log.totalItems,
          },
          dependsOnOperationIds: reference.dependencies,
          createdAt: now,
          status: 'pending',
          attemptCount: 0,
        });
        await inspectionLogsTable.add(localLog);
      },
    );
  
}); }

  public async deleteInspectionLog(logId: string): Promise<void> { return withIndexedDbMutationLock(async () => {
    if (this.userId === 'local') {
      const existing = await inspectionLogsTable.get(logId);
      if (existing && (existing.userId ?? 'local') === this.userId) {
        await inspectionLogsTable.delete(logId);
      }
      return;
    }

    await localDb.transaction(
      'rw',
      [vehiclesTable, inspectionLogsTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const existing = await inspectionLogsTable.get(logId);
        if (!existing || (existing.userId ?? 'local') !== this.userId) return;
        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'inspectionLog', logId])
          .first();
        if (!identity?.remoteId) {
          throw new Error(`Inspection log ${logId} has no remote identity; refusing an unsafe delete.`);
        }
        const reference = await this.getRemoteVehicleReference(existing.vehicleId);
        // Query by the indexed entity type, then scope by owner/local ID.
        // The compound index includes the auto-increment sequence key; depending
        // on legacy Dexie rows, that key may be absent from index entries. A
        // filtered entity query still sees every prior operation for this log.
        const previousOperations = await syncOutboxTable
          .where('entityType')
          .equals('inspectionLog')
          .filter((operation) => operation.userId === this.userId && operation.localId === logId)
          .toArray();
        const dependencies = Array.from(
          new Set([
            ...reference.dependencies,
            ...previousOperations
              .filter((operation) => operation.status !== 'acknowledged')
              .map((operation) => operation.operationId),
          ]),
        );
        const deletedAt = new Date();
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'inspectionLog',
          localId: logId,
          remoteId: identity.remoteId,
          operationType: 'delete',
          payload: { vehicleId: reference.remoteVehicleId },
          dependsOnOperationIds: dependencies,
          createdAt: deletedAt,
          status: 'pending',
          attemptCount: 0,
        });
        await syncIdentityMapTable.update(identity.id!, {
          remoteDeleted: true,
          updatedAt: deletedAt,
        });
        await inspectionLogsTable.delete(logId);
      },
    );
  
}); }

  private mapToChecklistState(local: LocalInspectionChecklistState): InspectionChecklistState {
    return {
      id: local.vehicleId,
      userId: local.userId ?? 'local',
      vehicleId: local.vehicleId,
      checkedItems: local.checkedItems,
      updatedAt: local.updatedAt,
    };
  }

  private mapToInspectionLog(local: LocalInspectionLog): InspectionLog {
    return {
      id: local.id?.toString() || '',
      userId: local.userId ?? 'local',
      vehicleId: local.vehicleId,
      vehicleName: local.vehicleName,
      date: local.date,
      itemCount: local.itemCount,
      totalItems: local.totalItems,
    };
  }
}
