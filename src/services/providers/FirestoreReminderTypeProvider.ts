import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  onSnapshot,
  getDocs,
} from 'firebase/firestore';
import { db } from '../firebase';
import { ReminderType } from '../../types';
import { IReminderTypeProvider, ReminderTypeData } from './types';
import { cleanData } from '../../utils/cleanData';
import { resolveVehicleIdentity, toLocalVehicleId } from '../vehicleIdentity';

export class FirestoreReminderTypeProvider implements IReminderTypeProvider {
  private userId: string;

  constructor(userId: string) {
    if (!userId) {
      throw new Error('FirestoreReminderTypeProvider requires a user ID.');
    }
    this.userId = userId;
  }

  public getReminderTypes(
    onUpdate: (data: ReminderType[]) => void,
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
        const q = query(collection(db, 'reminderTypes'), where('userId', '==', this.userId));
        unsubscribe = onSnapshot(q, (snapshot) => {
          void Promise.all(snapshot.docs.map(async (item) => {
            const data = item.data();
            const mapped = {
              id: item.id,
              name: data.name,
              icon: data.icon,
              isCustom: true,
              vehicleId: data.vehicleId,
              defaultIntervalKm: data.defaultIntervalKm,
              defaultIntervalDays: data.defaultIntervalDays,
            } as ReminderType;
            return data.vehicleId ? toLocalVehicleId(this.userId, mapped) : mapped;
          })).then((types) => {
            onUpdate(identity
              ? types.filter((type) => !type.vehicleId || type.vehicleId === identity.localId)
              : types);
          }).catch((error) => console.error('Unable to normalize reminder Vehicle references:', error));
        });
      } catch (error) {
        console.error('Unable to resolve reminder Vehicle filter:', error);
        onUpdate([]);
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }

  public async getAll(vehicleId?: string): Promise<ReminderType[]> {
    const identity = vehicleId
      ? await resolveVehicleIdentity(this.userId, vehicleId)
      : null;
    const q = query(collection(db, 'reminderTypes'), where('userId', '==', this.userId));
    const snapshot = await getDocs(q);
    const types = await Promise.all(snapshot.docs.map(async (item) => {
      const data = item.data();
      const mapped = {
        id: item.id,
        name: data.name,
        icon: data.icon,
        isCustom: true,
        vehicleId: data.vehicleId,
        defaultIntervalKm: data.defaultIntervalKm,
        defaultIntervalDays: data.defaultIntervalDays,
      } as ReminderType;
      return data.vehicleId ? toLocalVehicleId(this.userId, mapped) : mapped;
    }));
    return identity
      ? types.filter((type) => !type.vehicleId || type.vehicleId === identity.localId)
      : types;
  }

  public async getById(id: string): Promise<ReminderType | null> {
    // This assumes the ID is the document ID
    const docRef = doc(db, 'reminderTypes', id);
    const snapshot = await import('firebase/firestore').then((m) => m.getDoc(docRef));

    if (!snapshot.exists()) return null;

    const data = snapshot.data();
    // Verify ownership
    if (data.userId !== this.userId) return null;

    const mapped = {
      id: snapshot.id,
      name: data.name,
      icon: data.icon,
      isCustom: true,
      vehicleId: data.vehicleId,
      defaultIntervalKm: data.defaultIntervalKm,
      defaultIntervalDays: data.defaultIntervalDays,
    } as ReminderType;
    return data.vehicleId ? toLocalVehicleId(this.userId, mapped) : mapped;
  }

  public async create(typeData: ReminderTypeData): Promise<string> {
    const identity = typeData.vehicleId !== undefined
      ? await resolveVehicleIdentity(this.userId, typeData.vehicleId)
      : null;
    const remoteData = identity ? { ...typeData, vehicleId: identity.remoteId } : typeData;
    const docRef = await addDoc(
      collection(db, 'reminderTypes'),
      cleanData({
        ...remoteData,
        userId: this.userId,
        isCustom: true,
      }),
    );
    return docRef.id;
  }

  public async update(id: string, updates: Partial<ReminderTypeData>): Promise<void> {
    const remoteUpdates = updates.vehicleId !== undefined
      ? { ...updates, vehicleId: (await resolveVehicleIdentity(this.userId, updates.vehicleId)).remoteId }
      : updates;
    const docRef = doc(db, 'reminderTypes', id);
    await updateDoc(docRef, cleanData(remoteUpdates));
  }

  public async delete(id: string): Promise<void> {
    await deleteDoc(doc(db, 'reminderTypes', id));
  }
}
