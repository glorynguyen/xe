import { collection, addDoc, updateDoc, deleteDoc, doc, query, where, onSnapshot, orderBy, Timestamp, QueryConstraint } from 'firebase/firestore';
import { db } from '../firebase';
import { MaintenanceRecord } from '../../types';
import { IMaintenanceRecordProvider, MaintenanceRecordData, MaintenanceRecordUpdateData } from './types';
import { cleanData } from '../../utils/cleanData';

export class FirestoreMaintenanceRecordProvider implements IMaintenanceRecordProvider {
    private userId: string;

    constructor(userId: string) {
        if (!userId) {
            throw new Error("FirestoreMaintenanceRecordProvider requires a user ID.");
        }
        this.userId = userId;
    }

    public getMaintenanceRecords(
        onUpdate: (data: MaintenanceRecord[]) => void,
        vehicleId?: string,
        reminderTypeId?: string
    ): () => void {
        const constraints: QueryConstraint[] = [
            where('userId', '==', this.userId)
        ];

        if (vehicleId) {
            constraints.push(where('vehicleId', '==', vehicleId));
        }

        if (reminderTypeId) {
            constraints.push(where('reminderTypeId', '==', reminderTypeId));
        }

        // Order by date descending
        constraints.push(orderBy('date', 'desc'));

        const q = query(collection(db, 'maintenanceRecords'), ...constraints);

        const unsubscribe = onSnapshot(q, (snapshot) => {
            const records: MaintenanceRecord[] = snapshot.docs.map((doc) => {
                const data = doc.data();
                return {
                    ...data,
                    id: doc.id,
                    date: data.date?.toDate() || new Date(),
                    warrantyUntilDate: data.warrantyUntilDate?.toDate(),
                    createdAt: data.createdAt?.toDate() || new Date(),
                    receiptPhotos: data.receiptPhotos ?? [],
                } as MaintenanceRecord;
            });
            onUpdate(records);
        });

        return unsubscribe;
    }

    public async addMaintenanceRecord(data: MaintenanceRecordData): Promise<void> {
        await addDoc(collection(db, 'maintenanceRecords'), cleanData({
            ...data,
            userId: this.userId,
            createdAt: Timestamp.now()
        }));
    }

    public async updateMaintenanceRecord(recordId: string, updates: MaintenanceRecordUpdateData): Promise<void> {
        const recordRef = doc(db, 'maintenanceRecords', recordId);
        await updateDoc(recordRef, cleanData(updates));
    }

    public async deleteMaintenanceRecord(recordId: string): Promise<void> {
        await deleteDoc(doc(db, 'maintenanceRecords', recordId));
    }

    public async getLastMaintenanceRecord(vehicleId: string, reminderTypeId: string): Promise<MaintenanceRecord | null> {
        // This is a bit inefficient without a specific query, but we can reuse the query logic
        // Or create a one-off query
        const q = query(
            collection(db, 'maintenanceRecords'),
            where('userId', '==', this.userId),
            where('vehicleId', '==', vehicleId),
            where('reminderTypeId', '==', reminderTypeId),
            orderBy('date', 'desc'),
            // limit(1) // We could limit to 1, but we need to fetch it
        );

        // We can't use getDocs easily here if we want to keep it consistent with the provider pattern
        // But for a single fetch it's fine. 
        // However, the interface returns Promise<MaintenanceRecord | null>

        // Let's use getDocs dynamically imported or just assume we can use it
        const { getDocs, limit } = await import('firebase/firestore');

        const limitedQ = query(q, limit(1));
        const snapshot = await getDocs(limitedQ);

        if (snapshot.empty) return null;

        const doc = snapshot.docs[0];
        const data = doc.data();

        return {
            ...data,
            id: doc.id,
            date: data.date?.toDate() || new Date(),
            warrantyUntilDate: data.warrantyUntilDate?.toDate(),
            createdAt: data.createdAt?.toDate() || new Date(),
            receiptPhotos: data.receiptPhotos ?? [],
        } as MaintenanceRecord;
    }
}
