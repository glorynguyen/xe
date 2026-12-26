import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  query,
  where,
  onSnapshot,
  orderBy,
  Timestamp,
  getDoc,
  getDocs,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { Vehicle } from '../../types';
import { IVehicleProvider, VehicleData, VehicleUpdateData } from './types';
import { cleanData } from '../../utils/cleanData';
import { updateVehicleWithRevision } from '../vehicleRevision';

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

  public async deleteVehicle(vehicleId: string): Promise<void> {
    const vehicleRef = doc(db, 'vehicles', vehicleId);
    const vehicleSnapshot = await getDoc(vehicleRef);
    if (!vehicleSnapshot.exists()) return;
    if (vehicleSnapshot.data().userId !== this.userId) {
      throw new Error('You do not have permission to delete this vehicle.');
    }

    // Query only this account's dependent records. Delete children before the parent so
    // retries remain safe if a large vehicle history spans multiple Firestore batches.
    const childCollections = [
      'oilChanges',
      'maintenanceRecords',
      'reminderTypes',
      'inspectionChecklistStates',
      'inspectionLogs',
      'vehicleDocuments',
    ];
    // Older documents may have persisted numeric vehicle IDs while current
    // documents use strings. Query both representations for numeric IDs.
    const numericVehicleId = Number(vehicleId);
    const vehicleIdValues: Array<string | number> = [vehicleId];
    if (Number.isSafeInteger(numericVehicleId) && numericVehicleId > 0) {
      vehicleIdValues.push(numericVehicleId);
    }

    const childSnapshots = await Promise.all(
      childCollections.map(async (name) => {
        const snapshots = await Promise.all(
          vehicleIdValues.map((value) =>
            getDocs(
              query(
                collection(db, name),
                where('userId', '==', this.userId),
                where('vehicleId', '==', value),
              ),
            ),
          ),
        );
        // A document can match only one representation in Firestore, but dedupe
        // defensively so retries never try to delete the same reference twice.
        const docsById = new Map<string, (typeof snapshots)[number]['docs'][number]>();
        snapshots.forEach((snapshot) =>
          snapshot.docs.forEach((item) => docsById.set(item.id, item)),
        );
        return Array.from(docsById.values());
      }),
    );

    const childRefs = childSnapshots.flatMap((documents) => documents.map((item) => item.ref));
    for (let offset = 0; offset < childRefs.length; offset += 450) {
      const batch = writeBatch(db);
      childRefs.slice(offset, offset + 450).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }

    // Re-check ownership immediately before deleting the parent.
    const latestVehicle = await getDoc(vehicleRef);
    if (latestVehicle.exists() && latestVehicle.data().userId === this.userId) {
      await deleteDoc(vehicleRef);
    }
  }
}
