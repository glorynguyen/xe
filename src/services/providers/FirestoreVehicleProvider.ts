import {
  collection,
  addDoc,
  updateDoc,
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
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      }),
    );
    return docRef.id;
  }

  public async updateVehicle(vehicleId: string, updates: VehicleUpdateData): Promise<void> {
    const vehicleRef = doc(db, 'vehicles', vehicleId);
    await updateDoc(
      vehicleRef,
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
    const childSnapshots = await Promise.all(childCollections.map((name) =>
      getDocs(query(
        collection(db, name),
        where('userId', '==', this.userId),
        where('vehicleId', '==', vehicleId),
      )),
    ));

    const childRefs = childSnapshots.flatMap((snapshot) => snapshot.docs.map((item) => item.ref));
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
