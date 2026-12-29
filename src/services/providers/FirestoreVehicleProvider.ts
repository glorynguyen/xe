import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { Vehicle } from '../../types';
import { IVehicleProvider, VehicleData, VehicleUpdateData } from './types';
import { cleanData } from '../../utils/cleanData';
import { materializeVehicleSnapshot } from '../vehicleSnapshotReconciliation';
import {
  nextVehicleRevision,
  readVehicleRevision,
  updateVehicleWithRevision,
} from '../vehicleRevision';

const DELETE_BATCH_SIZE = 450;
const DELETE_CHILD_COLLECTIONS = [
  'oilChanges',
  'maintenanceRecords',
  'reminderTypes',
  'inspectionChecklistStates',
  'inspectionLogs',
  'vehicleDocuments',
  'fuelRecords',
  'parts',
] as const;

export class FirestoreVehicleProvider implements IVehicleProvider {
  private userId: string;
  private deleteOperations = new Map<string, Promise<void>>();

  constructor(userId: string) {
    if (!userId) {
      throw new Error('FirestoreVehicleProvider requires a user ID.');
    }
    this.userId = userId;
  }

  public getVehicles(onVehiclesUpdate: (vehicles: Vehicle[]) => void): () => void {
    const q = query(
      collection(db, 'vehicles'),
      where('userId', '==', this.userId),
      orderBy('createdAt', 'desc'),
    );

    return onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
      if (snapshot.metadata.fromCache) return;
      const allVehicles: Vehicle[] = snapshot.docs.map((snapshotDoc) => {
        const data = snapshotDoc.data();
        return {
          ...data,
          id: snapshotDoc.id,
          createdAt: data.createdAt?.toDate() || new Date(),
          updatedAt: data.updatedAt?.toDate() || new Date(),
          currentOdometerUpdatedAt:
            data.currentOdometerUpdatedAt?.toDate?.() ?? data.currentOdometerUpdatedAt,
        } as Vehicle;
      });

      // Mirror owner-scoped snapshots into Dexie. Authenticated UI reads are now
      // Dexie-first; this provider remains the one-way cloud snapshot source.
      // The reconciler preserves every non-acknowledged local intent.
      void materializeVehicleSnapshot(
        this.userId,
        snapshot.docs.map((snapshotDoc) => ({ id: snapshotDoc.id, data: snapshotDoc.data() })),
      ).catch((error) => {
        console.error('Error materializing Firestore Vehicles to IndexedDB:', error);
      });

      // A tombstone is intentionally hidden from normal UI reads. Seeing one on
      // startup also resumes an interrupted client-side child cleanup.
      allVehicles
        .filter((vehicle) => vehicle.lifecycle === 'deleting')
        .forEach((vehicle) => {
          void this.deleteVehicle(vehicle.id).catch((error) => {
            console.error(`Unable to resume deletion for Vehicle ${vehicle.id}:`, error);
          });
        });

      onVehiclesUpdate(allVehicles.filter((vehicle) => vehicle.lifecycle !== 'deleting'));
    });
  }

  public async addVehicle(vehicleData: VehicleData): Promise<string> {
    const docRef = await addDoc(
      collection(db, 'vehicles'),
      cleanData({
        ...vehicleData,
        userId: this.userId,
        revision: 1,
        lifecycle: 'active',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      }),
    );
    return docRef.id;
  }

  public async updateVehicle(vehicleId: string, updates: VehicleUpdateData): Promise<void> {
    await updateVehicleWithRevision(
      db,
      this.userId,
      vehicleId,
      cleanData({
        ...updates,
        updatedAt: Timestamp.now(),
      }),
    );
  }

  public deleteVehicle(vehicleId: string): Promise<void> {
    const existing = this.deleteOperations.get(vehicleId);
    if (existing) return existing;

    const operation = this.performVehicleDelete(vehicleId).finally(() => {
      this.deleteOperations.delete(vehicleId);
    });
    this.deleteOperations.set(vehicleId, operation);
    return operation;
  }

  private async performVehicleDelete(vehicleId: string): Promise<void> {
    const vehicleRef = doc(db, 'vehicles', vehicleId);
    const generatedOperationId = crypto.randomUUID();

    // The owner performs the only allowed lifecycle transition. Firestore Rules
    // validate the transition and fence all Vehicle-bound child writes at commit.
    const operationId = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(vehicleRef);
      if (!snapshot.exists()) return null;

      const vehicle = snapshot.data();
      if (vehicle.userId !== this.userId) {
        throw new Error('You do not have permission to delete this vehicle.');
      }

      const lifecycle = vehicle.lifecycle ?? 'active';
      if (lifecycle === 'deleting') {
        if (typeof vehicle.deleteOperationId !== 'string' || !vehicle.deleteOperationId) {
          throw new Error('The Vehicle tombstone is missing its delete operation ID.');
        }
        return vehicle.deleteOperationId;
      }
      if (lifecycle !== 'active') {
        throw new Error(`Vehicle ${vehicleId} has an unsupported lifecycle state.`);
      }
      if (vehicle.deleteOperationId !== undefined || vehicle.deleteRequestedAt !== undefined) {
        throw new Error('The active Vehicle contains stale deletion metadata.');
      }

      const revision = nextVehicleRevision(readVehicleRevision(vehicle.revision));
      transaction.update(vehicleRef, {
        lifecycle: 'deleting',
        deleteOperationId: generatedOperationId,
        deleteRequestedAt: serverTimestamp(),
        revision,
      });
      return generatedOperationId;
    });

    // A missing parent is already absent. Otherwise keep the parent tombstone
    // permanently: Firestore Rules cannot prove a recursive child cascade is empty.
    if (!operationId) return;

    const numericVehicleId = Number(vehicleId);
    const vehicleIdValues: Array<string | number> = [vehicleId];
    if (
      Number.isSafeInteger(numericVehicleId) &&
      numericVehicleId >= 0 &&
      String(numericVehicleId) === vehicleId
    ) {
      vehicleIdValues.push(numericVehicleId);
    }

    for (const collectionName of DELETE_CHILD_COLLECTIONS) {
      while (true) {
        const snapshots = await Promise.all(
          vehicleIdValues.map((value) =>
            getDocs(
              query(
                collection(db, collectionName),
                where('userId', '==', this.userId),
                where('vehicleId', '==', value),
                limit(DELETE_BATCH_SIZE),
              ),
            ),
          ),
        );

        const documentsById = new Map<string, (typeof snapshots)[number]['docs'][number]>();
        snapshots.forEach((snapshot) =>
          snapshot.docs.forEach((item) => documentsById.set(item.id, item)),
        );
        const childDocuments = Array.from(documentsById.values());
        if (childDocuments.length === 0) break;

        for (let offset = 0; offset < childDocuments.length; offset += DELETE_BATCH_SIZE) {
          const batch = writeBatch(db);
          childDocuments
            .slice(offset, offset + DELETE_BATCH_SIZE)
            .forEach((item) => batch.delete(item.ref));
          await batch.commit();
        }
      }
    }
  }
}
