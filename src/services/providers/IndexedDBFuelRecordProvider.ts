import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import localDb, {
  fuelRecordsTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
  type LocalFuelRecord,
} from '../localDb';
import type { FuelRecord } from '../../types';

export type FuelRecordData = Omit<FuelRecord, 'id' | 'userId' | 'createdAt'>;

function stableId(): string {
  return crypto.randomUUID();
}

function parseLocalVehicleId(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== value) {
    throw new Error(`Invalid local Vehicle ID for Fuel record: ${value}`);
  }
  return id;
}

export class IndexedDBFuelRecordProvider {
  constructor(private readonly userId = 'local') {}

  async addFuelRecord(data: FuelRecordData): Promise<string> {
    return withIndexedDbMutationLock(async () => {
      const now = new Date();
      const localVehicleId = parseLocalVehicleId(data.vehicleId);
      const localRecord: LocalFuelRecord = {
        ...data,
        id: stableId(),
        vehicleId: String(localVehicleId),
        userId: this.userId,
        createdAt: now,
      };

      if (this.userId === 'local') {
        await fuelRecordsTable.add(localRecord);
        return localRecord.id;
      }

      await localDb.transaction(
        'rw',
        [fuelRecordsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        async () => {
          const vehicle = await vehiclesTable.get(localVehicleId);
          if (!vehicle || (vehicle.userId ?? 'local') !== this.userId ||
              vehicle.lifecycle === 'deleting') {
            throw new Error('A Fuel record must reference an active Vehicle owned by this account.');
          }
          const vehicleIdentity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'vehicle', String(localVehicleId)])
            .first();
          if (!vehicleIdentity?.remoteId) {
            throw new Error('Fuel record parent Vehicle has no persisted remote identity.');
          }
          const vehicleOperations = await syncOutboxTable
            .where('[userId+entityType+localId+sequence]')
            .between(
              [this.userId, 'vehicle', String(localVehicleId), 0],
              [this.userId, 'vehicle', String(localVehicleId), Number.MAX_SAFE_INTEGER],
            )
            .toArray();
          const pendingVehicleOperations = vehicleOperations.filter(
            (entry) => entry.status !== 'acknowledged',
          );
          if (pendingVehicleOperations.some((entry) => entry.operationType === 'delete')) {
            throw new Error('Cannot add a Fuel record while its Vehicle is pending deletion.');
          }

          await fuelRecordsTable.add(localRecord);
          await syncIdentityMapTable.add({
            userId: this.userId,
            entityType: 'fuelRecord',
            localId: localRecord.id,
            remoteId: localRecord.id,
            createdAt: now,
            updatedAt: now,
          });
          await syncOutboxTable.add({
            operationId: stableId(),
            userId: this.userId,
            entityType: 'fuelRecord',
            localId: localRecord.id,
            remoteId: localRecord.id,
            operationType: 'create',
            payload: {
              userId: this.userId,
              vehicleId: vehicleIdentity.remoteId,
              date: localRecord.date,
              odometer: localRecord.odometer,
              liters: localRecord.liters,
              ...(localRecord.totalCost !== undefined ? { totalCost: localRecord.totalCost } : {}),
              fullTank: localRecord.fullTank,
              ...(localRecord.notes !== undefined ? { notes: localRecord.notes } : {}),
              createdAt: localRecord.createdAt,
            },
            dependsOnOperationIds: pendingVehicleOperations.map((entry) => entry.operationId),
            createdAt: now,
            status: 'pending',
            attemptCount: 0,
          });
        },
      );
      return localRecord.id;
    });
  }

  async deleteFuelRecord(id: string): Promise<void> {
    return withIndexedDbMutationLock(async () => {
      if (this.userId === 'local') {
        const existing = await fuelRecordsTable.get(id);
        if (existing && (existing.userId ?? 'local') === this.userId) {
          await fuelRecordsTable.delete(id);
        }
        return;
      }

      await localDb.transaction(
        'rw',
        [fuelRecordsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
        async () => {
          const existing = await fuelRecordsTable.get(id);
          if (!existing || existing.userId !== this.userId) return;
          const identity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'fuelRecord', id])
            .first();
          if (!identity?.remoteId) {
            throw new Error(`Fuel record ${id} has no remote identity; refusing an unsafe delete.`);
          }

          const localVehicleId = parseLocalVehicleId(existing.vehicleId);
          const vehicle = await vehiclesTable.get(localVehicleId);
          const vehicleIdentity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'vehicle', String(localVehicleId)])
            .first();
          if (!vehicle || (vehicle.userId ?? 'local') !== this.userId || !vehicleIdentity?.remoteId) {
            throw new Error('Fuel record parent Vehicle identity is missing or not owned by this account.');
          }

          const vehicleOperations = await syncOutboxTable
            .where('[userId+entityType+localId+sequence]')
            .between(
              [this.userId, 'vehicle', String(localVehicleId), 0],
              [this.userId, 'vehicle', String(localVehicleId), Number.MAX_SAFE_INTEGER],
            )
            .toArray();
          const recordOperations = await syncOutboxTable
            .where('[userId+entityType+localId+sequence]')
            .between(
              [this.userId, 'fuelRecord', id, 0],
              [this.userId, 'fuelRecord', id, Number.MAX_SAFE_INTEGER],
            )
            .toArray();
          const dependencies = Array.from(new Set([
            ...vehicleOperations
              .filter((entry) => entry.status !== 'acknowledged')
              .map((entry) => entry.operationId),
            ...recordOperations
              .filter((entry) => entry.status !== 'acknowledged')
              .map((entry) => entry.operationId),
          ]));

          await syncOutboxTable.add({
            operationId: stableId(),
            userId: this.userId,
            entityType: 'fuelRecord',
            localId: id,
            remoteId: identity.remoteId,
            operationType: 'delete',
            payload: { vehicleId: vehicleIdentity.remoteId },
            dependsOnOperationIds: dependencies,
            createdAt: new Date(),
            status: 'pending',
            attemptCount: 0,
          });
          await fuelRecordsTable.delete(id);
        },
      );
    });
  }
}
