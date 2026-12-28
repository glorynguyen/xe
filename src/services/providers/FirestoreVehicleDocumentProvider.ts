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
import { resolveVehicleIdentity, toLocalVehicleId } from '../vehicleIdentity';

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
    let unsubscribe = () => {};
    let cancelled = false;
    void (async () => {
      try {
        const identity = vehicleId
          ? await resolveVehicleIdentity(this.userId, vehicleId)
          : null;
        if (cancelled) return;
        const constraints: QueryConstraint[] = [where('userId', '==', this.userId)];
        if (identity) constraints.push(where('vehicleId', 'in', [identity.remoteId, identity.localId]));
        const q = query(collection(db, 'vehicleDocuments'), ...constraints);
        if (cancelled) return;
        unsubscribe = onSnapshot(q, (snapshot) => {
          void Promise.all(snapshot.docs
            .filter((docSnap) => docSnap.data().isDeleted !== true)
            .map(async (docSnap) => {
              const data = docSnap.data();
              const mapped = {
                ...data,
                id: docSnap.id,
                issueDate: data.issueDate?.toDate(),
                expiryDate: data.expiryDate?.toDate() || new Date(),
                createdAt: data.createdAt?.toDate() || new Date(),
                updatedAt: data.updatedAt?.toDate() || new Date(),
                receiptPhotos: data.receiptPhotos ?? [],
              } as VehicleDocument;
              return toLocalVehicleId(this.userId, mapped);
            }))
            .then((docs) => {
              docs.sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());
              onUpdate(docs);
            })
            .catch((error) => console.error('Unable to normalize document Vehicle references:', error));
        });
      } catch (error) {
        console.error('Unable to resolve document Vehicle filter:', error);
        onUpdate([]);
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }

  public async addVehicleDocument(data: VehicleDocumentData): Promise<void> {
    const identity = await resolveVehicleIdentity(this.userId, data.vehicleId);
    const remoteData = { ...data, vehicleId: identity.remoteId };
    const docRef = doc(collection(db, 'vehicleDocuments'));
    await setDoc(
      docRef,
      cleanData({
        ...remoteData,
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
    const remoteUpdates = updates.vehicleId !== undefined
      ? { ...updates, vehicleId: (await resolveVehicleIdentity(this.userId, updates.vehicleId)).remoteId }
      : updates;
    const docRef = doc(db, 'vehicleDocuments', id);
    await updateDoc(
      docRef,
      cleanData({
        ...remoteUpdates,
        updatedAt: Timestamp.now(),
      }),
    );
  }

  public async deleteVehicleDocument(id: string): Promise<void> {
    await deleteDoc(doc(db, 'vehicleDocuments', id));
  }
}
