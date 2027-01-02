import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import { IVehicleProvider, VehicleData, VehicleUpdateData } from './types';
import {
  vehiclesTable,
  oilChangesTable,
  maintenanceRecordsTable,
  reminderTypesTable,
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  vehicleDocumentsTable,
  fuelRecordsTable,
  partsTable,
  receiptPhotosTable,
  receiptPhotoJobsTable,
  LocalVehicle,
  LocalReminderType,
  syncIdentityMapTable,
  syncOutboxTable,
} from '../localDb';
import { Vehicle } from '../../types';
import { liveQuery } from 'dexie';
import localDb from '../localDb';
import { mapLocalVehicleToFirestore } from '../../utils/vehicleSyncMapper';
import { DEFAULT_REMINDER_TYPES } from '../defaults';

async function mapReminderIntervalsToRemote(
  intervals: NonNullable<LocalVehicle['reminderIntervals']>,
  identities: Array<{ entityType: string; localId: string; remoteId: string }>,
  reminderTypes: Array<Pick<LocalReminderType, 'id' | 'isCustom' | 'userId'>>,
  userId: string,
): Promise<{
  intervals: NonNullable<LocalVehicle['reminderIntervals']>;
  dependsOnOperationIds: string[];
}> {
  const reminderTypeIds = new Map(
    identities
      .filter((entry) => entry.entityType === 'reminderType')
      .map((entry) => [entry.localId, entry.remoteId]),
  );
  const localIdByRemoteId = new Map(
    identities
      .filter((entry) => entry.entityType === 'reminderType')
      .map((entry) => [entry.remoteId, entry.localId]),
  );
  // Normalize built-in and account-owned rows before combining them: the
  // built-in definitions intentionally have no userId field.
  const localTypes = new Map<string, { isCustom: boolean; userId?: string }>();
  DEFAULT_REMINDER_TYPES.forEach((type) => {
    localTypes.set(String(type.id), { isCustom: false });
  });
  reminderTypes.forEach((type) => {
    localTypes.set(String(type.id), {
      isCustom: type.isCustom,
      userId: type.userId,
    });
  });

  const dependencies = new Set<string>();
  const mappedEntries = await Promise.all(
    Object.entries(intervals).map(async ([typeId, value]) => {
      // Firestore snapshots and online UI already use the canonical remote ID.
      // Keep it unchanged; the localId branch below handles offline-created types.
      const mappedLocalId = localIdByRemoteId.get(typeId);
      if (mappedLocalId) {
        const localType = localTypes.get(mappedLocalId);
        if (localType && (localType.userId ?? 'local') !== userId) {
          throw new Error(`Vehicle reminder interval references a custom type outside account ${userId}`);
        }
        if (localType) {
          const previousOperations = await syncOutboxTable
            .where('userId').equals(userId)
            .filter((operation) =>
              operation.entityType === 'reminderType' && operation.localId === mappedLocalId,
            )
            .toArray();
          const pendingOperations = previousOperations.filter(
            (operation) => operation.status !== 'acknowledged' && operation.status !== 'superseded',
          );
          if (pendingOperations.some((operation) => operation.operationType === 'delete')) {
            throw new Error(`Vehicle reminder interval references custom reminder type ${typeId} pending deletion`);
          }
          pendingOperations.forEach((operation) => dependencies.add(operation.operationId));
        }
        return [typeId, value] as const;
      }

      const localType = localTypes.get(typeId);
      if (!localType) {
        const mappedRemoteId = reminderTypeIds.get(typeId);
        if (mappedRemoteId) return [mappedRemoteId, value] as const;
        // A cloud-created custom type may not have a local identity-map row yet.
        // Treat its opaque document ID as canonical rather than blocking unrelated
        // Vehicle edits (e.g. odometer-only updates).
        return [typeId, value] as const;
      }
      if (!localType.isCustom) return [typeId, value] as const;
      if ((localType.userId ?? 'local') !== userId) {
        throw new Error(
          `Vehicle reminder interval references a custom type outside account ${userId}`,
        );
      }
      const remoteId = reminderTypeIds.get(typeId);
      if (!remoteId) {
        throw new Error(
          `Custom reminder type ${typeId} has no remote identity; refusing to enqueue Vehicle mutation`,
        );
      }

      const previousOperations = await syncOutboxTable
        .where('userId').equals(userId)
        .filter((operation) => operation.entityType === 'reminderType' && operation.localId === typeId)
        .toArray();
      const pendingOperations = previousOperations.filter(
        (operation) => operation.status !== 'acknowledged',
      );
      if (pendingOperations.some((operation) => operation.operationType === 'delete')) {
        throw new Error(
          `Vehicle reminder interval references custom reminder type ${typeId} pending deletion`,
        );
      }
      pendingOperations.forEach((operation) => dependencies.add(operation.operationId));
      return [remoteId, value] as const;
    }),
  );

  return {
    intervals: Object.fromEntries(mappedEntries),
    dependsOnOperationIds: Array.from(dependencies),
  };
}

function createStableId(): string {
  return crypto.randomUUID();
}

export class IndexedDBVehicleProvider implements IVehicleProvider {
  constructor(private readonly userId = 'local') {}

  public getVehicles(onVehiclesUpdate: (vehicles: Vehicle[]) => void): () => void {
    const subscription = liveQuery(async () =>
      (await vehiclesTable.orderBy('createdAt').reverse().toArray()).filter(
        (vehicle) =>
          (vehicle.userId ?? 'local') === this.userId && vehicle.lifecycle !== 'deleting',
      ),
    ).subscribe({
      next: (localVehicles) =>
        onVehiclesUpdate(
          localVehicles.map(
            (v) =>
              ({
                ...v,
                userId: v.userId ?? 'local',
                id: v.id!.toString(),
              }) as Vehicle,
          ),
        ),
      error: (error) => console.error('Error observing vehicles:', error),
    });
    return () => subscription.unsubscribe();
  }

  public async addVehicle(vehicleData: VehicleData): Promise<string> { return withIndexedDbMutationLock(async () => {
    const now = new Date();
    const newVehicle: LocalVehicle = {
      ...vehicleData,
      userId: this.userId,
      syncRevision: 0,
      createdAt: now,
      updatedAt: now,
    };

    if (this.userId === 'local') {
      const id = await localDb.transaction('rw', [vehiclesTable], () =>
        vehiclesTable.add(newVehicle),
      );
      return String(id);
    }

    let localId = 0;
    await localDb.transaction(
      'rw',
      [vehiclesTable, reminderTypesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const generatedId = await vehiclesTable.add(newVehicle);
        if (typeof generatedId !== 'number' || !Number.isSafeInteger(generatedId)) {
          throw new Error('Dexie did not return a valid numeric Vehicle ID');
        }
        localId = generatedId;
        const remoteId = createStableId();
        await syncIdentityMapTable.add({
          userId: this.userId,
          entityType: 'vehicle',
          localId: String(localId),
          remoteId,
          createdAt: now,
          updatedAt: now,
        });
        const [identities, reminderTypes] = await Promise.all([
          syncIdentityMapTable.where('userId').equals(this.userId).toArray(),
          reminderTypesTable.toArray(),
        ]);
        const {
          intervals: reminderIntervals,
          dependsOnOperationIds,
        } = await mapReminderIntervalsToRemote(
          newVehicle.reminderIntervals ?? {},
          identities,
          reminderTypes,
          this.userId,
        );
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'vehicle',
          localId: String(localId),
          remoteId,
          operationType: 'create',
          payload: {
            ...mapLocalVehicleToFirestore(newVehicle, this.userId, reminderIntervals, now),
            revision: 1,
            lifecycle: 'active',
          },
          dependsOnOperationIds,
          createdAt: now,
          status: 'pending',
          attemptCount: 0,
        });
      },
    );
    return String(localId);
  
}); }

  public async updateVehicle(vehicleId: string, updates: VehicleUpdateData): Promise<void> { return withIndexedDbMutationLock(async () => {
    const id = Number(vehicleId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Invalid vehicle ID: ${vehicleId}`);

    const now = new Date();
    await localDb.transaction(
      'rw',
      [vehiclesTable, reminderTypesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const existing = await vehiclesTable.get(id);
        if (!existing || (existing.userId ?? 'local') !== this.userId) return;
        if (existing.lifecycle === 'deleting') {
          throw new Error('Cannot update a Vehicle while its remote deletion is in progress.');
        }

        const updatedVehicle: LocalVehicle = {
          ...existing,
          ...updates,
          userId: this.userId,
          updatedAt: now,
        };

        if (this.userId !== 'local') {
          const identity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'vehicle', String(id)])
            .first();
          if (!identity) {
            throw new Error(
              `Vehicle ${vehicleId} has no remote identity; refusing to enqueue an update that could create or overwrite the wrong cloud document.`,
            );
          }

          const [identities, reminderTypes] = await Promise.all([
            syncIdentityMapTable.where('userId').equals(this.userId).toArray(),
            reminderTypesTable.toArray(),
          ]);
          const previousOperations = await syncOutboxTable
            .where('userId').equals(this.userId)
            .filter((operation) => operation.entityType === 'vehicle' && operation.localId === String(id))
            .toArray();
          const pendingOperations = previousOperations.filter(
            (operation) => operation.status !== 'acknowledged' && operation.status !== 'superseded',
          );
          const {
            intervals: reminderIntervals,
            dependsOnOperationIds: dependsOnReminderTypeOperations,
          } = await mapReminderIntervalsToRemote(
            updatedVehicle.reminderIntervals ?? {},
            identities,
            reminderTypes,
            this.userId,
          );
          await syncOutboxTable.add({
            operationId: createStableId(),
            userId: this.userId,
            entityType: 'vehicle',
            localId: String(id),
            remoteId: identity.remoteId,
            operationType: 'update',
            payload: mapLocalVehicleToFirestore(
              updatedVehicle,
              this.userId,
              reminderIntervals,
              now,
            ),
            // Each queued update consumes one revision after the last acknowledged
            // revision (or the pending create's initial revision). Dependencies
            // guarantee these projected revisions are applied in sequence.
            baseRevision:
              Math.max(
                existing.syncRevision ?? 0,
                pendingOperations.some((operation) => operation.operationType === 'create') ? 1 : 0,
              ) +
              pendingOperations.filter((operation) => operation.operationType === 'update').length,
            dependsOnOperationIds: Array.from(
              new Set([
                ...pendingOperations.map((operation) => operation.operationId),
                ...dependsOnReminderTypeOperations,
              ]),
            ),
            createdAt: now,
            status: 'pending',
            attemptCount: 0,
          });
        }

        await vehiclesTable.update(id, { ...updates, updatedAt: now });
      },
    );
  
}); }

  public async deleteVehicle(vehicleId: string): Promise<void> { return withIndexedDbMutationLock(async () => {
    const id = Number(vehicleId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Invalid vehicle ID: ${vehicleId}`);

    await localDb.transaction(
      'rw',
      [
        vehiclesTable,
        oilChangesTable,
        maintenanceRecordsTable,
        reminderTypesTable,
        inspectionChecklistStatesTable,
        inspectionLogsTable,
        vehicleDocumentsTable,
        fuelRecordsTable,
        partsTable,
        receiptPhotosTable,
        receiptPhotoJobsTable,
        syncIdentityMapTable,
        syncOutboxTable,
      ],
      async () => {
        const vehicle = await vehiclesTable.get(id);
        if (!vehicle || (vehicle.userId ?? 'local') !== this.userId) return;

        let remoteId: string | undefined;
        let baseRevision = vehicle.syncRevision ?? 0;
        let dependsOnOperationIds: string[] = [];
        if (this.userId !== 'local') {
          const identity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'vehicle', String(id)])
            .first();
          const previousOperations = await syncOutboxTable
            .where('userId').equals(this.userId)
            .filter((operation) => operation.entityType === 'vehicle' && operation.localId === String(id))
            .toArray();
          const pendingOperations = previousOperations.filter(
            (operation) => operation.status !== 'acknowledged' && operation.status !== 'superseded',
          );

          if (!identity?.remoteId) {
            if (pendingOperations.length > 0) {
              throw new Error(
                `Vehicle ${vehicleId} has pending sync operations but no remote identity; refusing an unsafe delete.`,
              );
            }
            // This is an unclaimed legacy/local-only row. It has no cloud
            // counterpart, so deleting it locally cannot target another document.
          } else {
            remoteId = identity.remoteId;
            baseRevision =
              Math.max(
                baseRevision,
                pendingOperations.some((operation) => operation.operationType === 'create') ? 1 : 0,
              ) +
              pendingOperations.filter((operation) => operation.operationType === 'update').length;
            const pendingChildOperations = (await syncOutboxTable
              .where('userId')
              .equals(this.userId)
              .toArray())
              .filter(
                (operation) =>
                  (operation.entityType === 'reminderType' ||
                    operation.entityType === 'maintenanceRecord' ||
                    operation.entityType === 'inspectionChecklistState' ||
                    operation.entityType === 'inspectionLog' ||
                    operation.entityType === 'vehicleDocument' ||
                    operation.entityType === 'fuelRecord' ||
                    operation.entityType === 'part' ||
                    operation.entityType === 'oilChange') &&
                  operation.status !== 'acknowledged' &&
                  operation.payload?.vehicleId === remoteId,
              );
            dependsOnOperationIds = Array.from(
              new Set([
                ...pendingOperations.map((operation) => operation.operationId),
                ...pendingChildOperations.map((operation) => operation.operationId),
              ]),
            );
          }
        }

        const belongsToThisAccount = (record: { userId?: string }) =>
          (record.userId ?? 'local') === this.userId;
        const maintenanceToDelete = await maintenanceRecordsTable
          .where('vehicleId')
          .equals(id)
          .and(belongsToThisAccount)
          .toArray();
        const documentsToDelete = await vehicleDocumentsTable
          .where('vehicleId')
          .equals(String(id))
          .and(belongsToThisAccount)
          .toArray();

        const deletingMaintenanceIds = new Set(maintenanceToDelete.map((record) => record.id));
        const deletingDocumentIds = new Set(documentsToDelete.map((record) => record.id));
        const [allMaintenance, allDocuments] = await Promise.all([
          maintenanceRecordsTable.toArray(),
          vehicleDocumentsTable.toArray(),
        ]);
        const stillReferencedPhotoIds = new Set([
          ...allMaintenance
            .filter((record) => !deletingMaintenanceIds.has(record.id))
            .flatMap((record) => (record.receiptPhotos ?? []).map((photo) => photo.id)),
          ...allDocuments
            .filter((record) => !deletingDocumentIds.has(record.id))
            .flatMap((record) => (record.receiptPhotos ?? []).map((photo) => photo.id)),
        ]);
        const candidatePhotoIds = new Set([
          ...maintenanceToDelete.flatMap((record) =>
            (record.receiptPhotos ?? []).map((photo) => photo.id),
          ),
          ...documentsToDelete.flatMap((record) =>
            (record.receiptPhotos ?? []).map((photo) => photo.id),
          ),
        ]);
        const accountPhotoJobs = await receiptPhotoJobsTable
          .where('userId')
          .equals(this.userId)
          .toArray();
        for (const photoId of candidatePhotoIds) {
          if (stillReferencedPhotoIds.has(photoId)) continue;

          // An upload may still need the local Blob, including while another
          // worker holds a lease or while a blocked job awaits explicit recovery.
          // Keep it until every account-owned upload job for this photo is terminal.
          const hasUnfinishedUpload = accountPhotoJobs.some(
            (job) =>
              job.photoId === photoId &&
              job.action === 'upload' &&
              job.status !== 'completed',
          );
          if (!hasUnfinishedUpload) await receiptPhotosTable.delete(photoId);
        }

        await oilChangesTable.where('vehicleId').equals(id).and(belongsToThisAccount).delete();
        await maintenanceRecordsTable
          .where('vehicleId')
          .equals(id)
          .and(belongsToThisAccount)
          .delete();
        await inspectionChecklistStatesTable
          .where('vehicleId')
          .equals(String(id))
          .and(belongsToThisAccount)
          .delete();
        await inspectionLogsTable
          .where('vehicleId')
          .equals(String(id))
          .and(belongsToThisAccount)
          .delete();
        await vehicleDocumentsTable
          .where('vehicleId')
          .equals(String(id))
          .and(belongsToThisAccount)
          .delete();
        await fuelRecordsTable
          .where('vehicleId')
          .equals(String(id))
          .and((r) => (r.userId ?? 'local') === this.userId)
          .delete();
        await partsTable
          .where('vehicleId')
          .equals(String(id))
          .and((r) => (r.userId ?? 'local') === this.userId)
          .delete();
        await reminderTypesTable
          .toCollection()
          .filter(
            (type) =>
              type.isCustom &&
              String(type.vehicleId) === String(id) &&
              (type.userId ?? 'local') === this.userId,
          )
          .delete();

        if (remoteId) {
          await syncOutboxTable.add({
            operationId: createStableId(),
            userId: this.userId,
            entityType: 'vehicle',
            localId: String(id),
            remoteId,
            operationType: 'delete',
            payload: null,
            baseRevision,
            dependsOnOperationIds,
            createdAt: new Date(),
            status: 'pending',
            attemptCount: 0,
          });
        }

        await vehiclesTable.delete(id);
      },
    );
  
}); }
}
