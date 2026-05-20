import { collection, addDoc, updateDoc, deleteDoc, doc, query, where, onSnapshot, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { ReminderType } from '../../types';
import { IReminderTypeProvider, ReminderTypeData } from './types';
import { cleanData } from '../../utils/cleanData';

export class FirestoreReminderTypeProvider implements IReminderTypeProvider {
    private userId: string;

    constructor(userId: string) {
        if (!userId) {
            throw new Error("FirestoreReminderTypeProvider requires a user ID.");
        }
        this.userId = userId;
    }

    public getReminderTypes(onUpdate: (data: ReminderType[]) => void, vehicleId?: string): () => void {
        const q = query(
            collection(db, 'reminderTypes'),
            where('userId', '==', this.userId)
        );

        const unsubscribe = onSnapshot(q, (snapshot) => {
            const types: ReminderType[] = snapshot.docs.map((doc) => {
                const data = doc.data();
                return {
                    id: doc.id,
                    name: data.name,
                    icon: data.icon,
                    isCustom: true, // All types in this collection are custom
                    vehicleId: data.vehicleId,
                    defaultIntervalKm: data.defaultIntervalKm,
                    defaultIntervalDays: data.defaultIntervalDays
                } as ReminderType;
            });

            if (vehicleId) {
                onUpdate(types.filter(t => !t.vehicleId || t.vehicleId === vehicleId));
            } else {
                onUpdate(types);
            }
        });

        return unsubscribe;
    }

    public async getAll(vehicleId?: string): Promise<ReminderType[]> {
        const q = query(
            collection(db, 'reminderTypes'),
            where('userId', '==', this.userId)
        );

        const snapshot = await getDocs(q);
        const types = snapshot.docs.map((doc) => {
            const data = doc.data();
            return {
                id: doc.id,
                name: data.name,
                icon: data.icon,
                isCustom: true,
                vehicleId: data.vehicleId,
                defaultIntervalKm: data.defaultIntervalKm,
                defaultIntervalDays: data.defaultIntervalDays
            } as ReminderType;
        });

        if (vehicleId) {
            return types.filter(t => !t.vehicleId || t.vehicleId === vehicleId);
        }
        return types;
    }

    public async getById(id: string): Promise<ReminderType | null> {
        // This assumes the ID is the document ID
        const docRef = doc(db, 'reminderTypes', id);
        const snapshot = await import('firebase/firestore').then(m => m.getDoc(docRef));

        if (!snapshot.exists()) return null;

        const data = snapshot.data();
        // Verify ownership
        if (data.userId !== this.userId) return null;

        return {
            id: snapshot.id,
            name: data.name,
            icon: data.icon,
            isCustom: true,
            vehicleId: data.vehicleId,
            defaultIntervalKm: data.defaultIntervalKm,
            defaultIntervalDays: data.defaultIntervalDays
        } as ReminderType;
    }

    public async create(typeData: ReminderTypeData): Promise<string> {
        const docRef = await addDoc(collection(db, 'reminderTypes'), cleanData({
            ...typeData,
            userId: this.userId,
            isCustom: true
        }));
        return docRef.id;
    }

    public async update(id: string, updates: Partial<ReminderTypeData>): Promise<void> {
        const docRef = doc(db, 'reminderTypes', id);
        await updateDoc(docRef, cleanData(updates));
    }

    public async delete(id: string): Promise<void> {
        await deleteDoc(doc(db, 'reminderTypes', id));
    }
}
