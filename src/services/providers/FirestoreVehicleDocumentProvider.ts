import {
  collection,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  onSnapshot,
  Timestamp,
  QueryConstraint,
  setDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { VehicleDocument } from '../../types';
import { IVehicleDocumentProvider, VehicleDocumentData, VehicleDocumentUpdateData } from './types';
import { cleanData } from '../../utils/cleanData';

export class FirestoreVehicleDocumentProvider implements IVehicleDocumentProvider {
  private userId: string;

  constructor(userId: string) {
    if (!userId) {
      throw new Error('FirestoreVehicleDocumentProvider requires a user ID.');
    }
    this.userId = userId;
  }

  public getVehicleDocuments(
    onUpdate: (data: VehicleDocument[]) => void,
    vehicleId?: string,
  ): () => void {
    const constraints: QueryConstraint[] = [where('userId', '==', this.userId)];

    if (vehicleId) {
      constraints.push(where('vehicleId', '==', vehicleId));
    }

    const q = query(collection(db, 'vehicleDocuments'), ...constraints);

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const docs: VehicleDocument[] = snapshot.docs
        .filter((docSnap) => docSnap.data().isDeleted !== true)
        .map((docSnap) => {
          const data = docSnap.data();
          return {
            ...data,
            id: docSnap.id,
            issueDate: data.issueDate?.toDate(),
            expiryDate: data.expiryDate?.toDate() || new Date(),
            createdAt: data.createdAt?.toDate() || new Date(),
            updatedAt: data.updatedAt?.toDate() || new Date(),
            receiptPhotos: data.receiptPhotos ?? [],
          } as VehicleDocument;
        });
      docs.sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());
      onUpdate(docs);
    });

    return unsubscribe;
  }

  public async addVehicleDocument(data: VehicleDocumentData): Promise<void> {
    const docRef = doc(collection(db, 'vehicleDocuments'));
    await setDoc(
      docRef,
      cleanData({
        ...data,
        userId: this.userId,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      }),
    );
  }

  public async updateVehicleDocument(
    id: string,
    updates: VehicleDocumentUpdateData,
  ): Promise<void> {
    const docRef = doc(db, 'vehicleDocuments', id);
    await updateDoc(
      docRef,
      cleanData({
        ...updates,
        updatedAt: Timestamp.now(),
      }),
    );
  }

  public async deleteVehicleDocument(id: string): Promise<void> {
    await deleteDoc(doc(db, 'vehicleDocuments', id));
  }
}
