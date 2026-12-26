import {
  collection,
  addDoc,
  doc,
  query,
  where,
  onSnapshot,
  orderBy,
  Timestamp,
  getDoc,
  getDocs,
  writeBatch,
  limit,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';
import { Vehicle } from '../../types';
import { IVehicleProvider, VehicleData, VehicleUpdateData } from './types';
import { cleanData } from '../../utils/cleanData';
import { updateVehicleWithRevision } from '../vehicleRevision';

type ReserveVehicleDeleteResult = {
  status: 'reserved' | 'already_reserved' | 'already_completed';
};

type FinalizeVehicleDeleteResult = {
  status: 'completed' | 'already_completed';
};

const DELETE_BATCH_SIZE = 450;

export class FirestoreVehicleProvider implements IVehicleProvider {
  private userId: string;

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

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const vehicleData: Vehicle[] = snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          ...data,
          id: doc.id,
          createdAt: data.createdAt?.toDate() || new Date(),
          updatedAt: data.updatedAt?.toDate() || new Date(),
          // Firestore returns Timestamp objects; normalize this field before
          // estimateCurrentOdometer passes it to the Date constructor.
          currentOdometerUpdatedAt:
            data.currentOdometerUpdatedAt?.toDate?.() ?? data.currentOdometerUpdatedAt,
        } as Vehicle;
      });
      onVehiclesUpdate(vehicleData);
    });

    return unsubscribe;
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

  private getDeleteOperation(vehicleId: string): { storageKey: string; operationId: string } {
    // Keep the same operation ID across retries in this browser. The server-side
    // reservation is durable, so a lost response can safely be retried.
    const storageKey = `vehicle-delete-operation:${this.userId}:${vehicleId}`;
    let operationId = localStorage.getItem(storageKey);
    if (!operationId) {
      operationId = crypto.randomUUID();
      localStorage.setItem(storageKey, operationId);
    }
    return { storageKey, operationId };
  }

  public async deleteVehicle(vehicleId: string): Promise<void> {
    const vehicleRef = doc(db, 'vehicles', vehicleId);
    const vehicleSnapshot = await getDoc(vehicleRef);
    let baseRevision = 0;

    if (vehicleSnapshot.exists()) {
      const vehicle = vehicleSnapshot.data();
      if (vehicle.userId !== this.userId) {
        throw new Error('You do not have permission to delete this vehicle.');
      }

      baseRevision = vehicle.revision === undefined ? 0 : vehicle.revision;
      if (!Number.isSafeInteger(baseRevision) || baseRevision < 0) {
        throw new Error('The Vehicle has an invalid revision and cannot be deleted safely.');
      }
    }

    const { storageKey, operationId } = this.getDeleteOperation(vehicleId);
    const reserveVehicleDelete = httpsCallable<
      { vehicleId: string; operationId: string; baseRevision: number },
      ReserveVehicleDeleteResult
    >(functions, 'reserveVehicleDelete');
    const reservation = await reserveVehicleDelete({
      vehicleId,
      operationId,
      baseRevision,
    });

    if (reservation.data.status === 'already_completed') {
      localStorage.removeItem(storageKey);
      return;
    }
    if (
      reservation.data.status !== 'reserved' &&
      reservation.data.status !== 'already_reserved'
    ) {
      throw new Error('The Vehicle delete reservation returned an unknown status.');
    }

    const childCollections = [
      'oilChanges',
      'maintenanceRecords',
      'reminderTypes',
      'inspectionChecklistStates',
      'inspectionLogs',
      'vehicleDocuments',
    ];

    // Preserve cleanup compatibility for legacy rows that stored numeric IDs.
    const numericVehicleId = Number(vehicleId);
    const vehicleIdValues: Array<string | number> = [vehicleId];
    if (
      Number.isSafeInteger(numericVehicleId) &&
      numericVehicleId >= 0 &&
      String(numericVehicleId) === vehicleId
    ) {
      vehicleIdValues.push(numericVehicleId);
    }

    // Drain each collection by re-querying after every committed bounded batch.
    // The durable reservation prevents supported clients from adding/updating
    // children while this loop runs; the finalizer independently verifies emptiness.
    for (const collectionName of childCollections) {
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

    const finalizeVehicleDelete = httpsCallable<
      { vehicleId: string; operationId: string },
      FinalizeVehicleDeleteResult
    >(functions, 'finalizeVehicleDelete');
    const finalized = await finalizeVehicleDelete({ vehicleId, operationId });
    if (
      finalized.data.status !== 'completed' &&
      finalized.data.status !== 'already_completed'
    ) {
      throw new Error('The Vehicle delete finalizer returned an unknown status.');
    }

    localStorage.removeItem(storageKey);
  }
}
