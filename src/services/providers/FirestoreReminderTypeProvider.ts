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
import localDb, { reminderTypesTable, syncIdentityMapTable, vehiclesTable } from '../localDb';
import { resolveVehicleIdentity, toLocalVehicleId } from '../vehicleIdentity';

export class FirestoreReminderTypeProvider implements IReminderTypeProvider {
  private userId: string;

  constructor(userId: string) {
    if (!userId) {
      throw new Error('FirestoreReminderTypeProvider requires a user ID.');
    }
    this.userId = userId;
  }

  private async persistRemoteType(
    remoteId: string,
    data: Record<string, unknown>,
  ): Promise<string> {
    return localDb.transaction(
      'rw',
      [reminderTypesTable, syncIdentityMapTable, vehiclesTable],
      async () => {
        const existing = await syncIdentityMapTable
          .where('[userId+entityType+remoteId]')
          .equals([this.userId, 'reminderType', remoteId])
          .first();
        const localId = existing?.localId ?? remoteId;
        if (!existing) {
          const now = new Date();
          await syncIdentityMapTable.add({
            userId: this.userId,
            entityType: 'reminderType',
            localId,
            remoteId,
            createdAt: now,
            updatedAt: now,
          });
        }
        let localVehicleId = typeof data.vehicleId === 'string' ? data.vehicleId : undefined;
        if (localVehicleId) {
          const vehicleIdentity = await syncIdentityMapTable
            .where('[userId+entityType+remoteId]')
            .equals([this.userId, 'vehicle', localVehicleId])
            .first();
          if (vehicleIdentity) localVehicleId = vehicleIdentity.localId;
        }
        await reminderTypesTable.put({
          id: localId,
          userId: this.userId,
          name: String(data.name ?? ''),
          icon: typeof data.icon === 'string' ? data.icon : undefined,
          isCustom: true,
          vehicleId: localVehicleId,
          defaultIntervalKm: typeof data.defaultIntervalKm === 'number' ? data.defaultIntervalKm : undefined,
          defaultIntervalDays: typeof data.defaultIntervalDays === 'number' ? data.defaultIntervalDays : undefined,
        });
        // If the Vehicle snapshot arrived before this ReminderType identity,
        // normalize its interval key now so the live UI never waits for another
        // Firestore Vehicle snapshot to make the custom type visible.
        if (localId !== remoteId) {
          const vehicles = await vehiclesTable.where('userId').equals(this.userId).toArray();
          for (const vehicle of vehicles) {
            const intervals = vehicle.reminderIntervals;
            if (!vehicle.id || !intervals || !(remoteId in intervals)) continue;
            await vehiclesTable.update(vehicle.id, {
              reminderIntervals: {
                ...intervals,
                [localId]: intervals[remoteId],
                [remoteId]: undefined,
              },
            });
            const normalized = { ...intervals, [localId]: intervals[remoteId] };
            delete normalized[remoteId];
            await vehiclesTable.update(vehicle.id, { reminderIntervals: normalized });
          }
        }
        return localId;
      },
    );
  }

  private async resolveRemoteTypeId(id: string): Promise<{ localId: string; remoteId: string }> {
    const byLocalId = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([this.userId, 'reminderType', id])
      .first();
    if (byLocalId) return { localId: byLocalId.localId, remoteId: byLocalId.remoteId };

    const byRemoteId = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([this.userId, 'reminderType', id])
      .first();
    if (byRemoteId) return { localId: byRemoteId.localId, remoteId: byRemoteId.remoteId };
    // Firestore-created legacy types use their document ID as the canonical key.
    return { localId: id, remoteId: id };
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
              id: await this.persistRemoteType(item.id, data),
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
        id: await this.persistRemoteType(item.id, data),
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
    const identity = await this.resolveRemoteTypeId(id);
    const docRef = doc(db, 'reminderTypes', identity.remoteId);
    const snapshot = await import('firebase/firestore').then((m) => m.getDoc(docRef));

    if (!snapshot.exists()) return null;

    const data = snapshot.data();
    // Verify ownership
    if (data.userId !== this.userId) return null;

    const mapped = {
      id: await this.persistRemoteType(snapshot.id, data),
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
    return this.persistRemoteType(docRef.id, typeData as unknown as Record<string, unknown>);
  }

  public async update(id: string, updates: Partial<ReminderTypeData>): Promise<void> {
    const identity = await this.resolveRemoteTypeId(id);
    const remoteUpdates = updates.vehicleId !== undefined
      ? { ...updates, vehicleId: (await resolveVehicleIdentity(this.userId, updates.vehicleId)).remoteId }
      : updates;
    await updateDoc(doc(db, 'reminderTypes', identity.remoteId), cleanData(remoteUpdates));
    const existing = await reminderTypesTable.get(identity.localId);
    if (existing) await reminderTypesTable.update(identity.localId, updates);
  }

  public async delete(id: string): Promise<void> {
    const identity = await this.resolveRemoteTypeId(id);
    await deleteDoc(doc(db, 'reminderTypes', identity.remoteId));
    await reminderTypesTable.delete(identity.localId);
  }
}
