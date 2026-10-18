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
    // Note: Deleting related oil changes should be handled by a Cloud Function for robustness.
    // For now, we only delete the vehicle document.
    await deleteDoc(doc(db, 'vehicles', vehicleId));
  }
}
