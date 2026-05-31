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
  limit,
  getDocs,
  Timestamp,
} from 'firebase/firestore';
import { db } from '../firebase';
import { OilChange } from '../../types';
import { IOilChangeProvider, OilChangeData, OilChangeUpdateData } from './types';
import { cleanData } from '../../utils/cleanData';

export class FirestoreOilChangeProvider implements IOilChangeProvider {
  private userId: string;

  constructor(userId: string) {
    if (!userId) {
      throw new Error('FirestoreOilChangeProvider requires a user ID.');
    }
    this.userId = userId;
  }

  public getOilChanges(onUpdate: (data: OilChange[]) => void, vehicleId?: string): () => void {
    let q = query(
      collection(db, 'oilChanges'),
      where('userId', '==', this.userId),
      orderBy('date', 'desc'),
    );

    if (vehicleId) {
      q = query(
        collection(db, 'oilChanges'),
        where('userId', '==', this.userId),
        where('vehicleId', '==', vehicleId),
        orderBy('date', 'desc'),
      );
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const oilChangeData: OilChange[] = snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          date: data.date?.toDate() || new Date(),
          createdAt: data.createdAt?.toDate() || new Date(),
        } as OilChange;
      });
      onUpdate(oilChangeData);
    });

    return unsubscribe;
  }

  public async addOilChange(data: OilChangeData): Promise<void> {
    await addDoc(
      collection(db, 'oilChanges'),
      cleanData({
        ...data,
        userId: this.userId,
        date: Timestamp.fromDate(new Date(data.date)),
        createdAt: Timestamp.now(),
      }),
    );
  }

  public async updateOilChange(oilChangeId: string, updates: OilChangeUpdateData): Promise<void> {
    const oilChangeRef = doc(db, 'oilChanges', oilChangeId);

    const dataToUpdate: Record<string, unknown> = { ...updates };
    if (updates.date) {
      dataToUpdate.date = Timestamp.fromDate(new Date(updates.date));
    }

    await updateDoc(oilChangeRef, cleanData(dataToUpdate));
  }

  public async deleteOilChange(oilChangeId: string): Promise<void> {
    await deleteDoc(doc(db, 'oilChanges', oilChangeId));
  }

  public async getLastOilChange(vehicleId: string): Promise<OilChange | null> {
    const q = query(
      collection(db, 'oilChanges'),
      where('userId', '==', this.userId),
      where('vehicleId', '==', vehicleId),
      orderBy('date', 'desc'),
      limit(1),
    );

    const snapshot = await getDocs(q);
    if (snapshot.empty) {
      return null;
    }

    const doc = snapshot.docs[0];
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      date: data.date?.toDate() || new Date(),
      createdAt: data.createdAt?.toDate() || new Date(),
    } as OilChange;
  }
}
