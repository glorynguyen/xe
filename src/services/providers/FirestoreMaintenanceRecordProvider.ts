import {
  collection,
  doc,
  query,
  where,
  onSnapshot,
  orderBy,
  Timestamp,
  QueryConstraint,
  DocumentData,
  getDocs,
  runTransaction,
} from 'firebase/firestore';
import { db } from '../firebase';
import { MaintenanceRecord } from '../../types';
import {
  IMaintenanceRecordProvider,
  MaintenanceRecordData,
  MaintenanceRecordUpdateData,
} from './types';
import { cleanData } from '../../utils/cleanData';

function createOperationId(): string {
  return crypto.randomUUID();
}

function readRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Maintenance record revision must be a non-negative safe integer.');
  }
  return value;
}

function nextRevision(revision: number): number {
  if (revision === Number.MAX_SAFE_INTEGER) {
    throw new Error('Maintenance record revision cannot be incremented safely.');
  }
  return revision + 1;
}

function mapRecord(id: string, data: DocumentData): MaintenanceRecord {
  return {
    ...data,
    id,
    date: data.date?.toDate?.() || new Date(),
    warrantyUntilDate: data.warrantyUntilDate?.toDate?.(),
    createdAt: data.createdAt?.toDate?.() || new Date(),
    receiptPhotos: data.receiptPhotos ?? [],
    revision: readRevision(data.revision),
  } as MaintenanceRecord;
}

export class FirestoreMaintenanceRecordProvider implements IMaintenanceRecordProvider {
  private userId: string;

  constructor(userId: string) {
    if (!userId) {
      throw new Error('FirestoreMaintenanceRecordProvider requires a user ID.');
    }
    this.userId = userId;
  }

  public getMaintenanceRecords(
    onUpdate: (data: MaintenanceRecord[]) => void,
    vehicleId?: string,
    reminderTypeId?: string,
  ): () => void {
    const constraints: QueryConstraint[] = [where('userId', '==', this.userId)];
    if (vehicleId) constraints.push(where('vehicleId', '==', vehicleId));
    if (reminderTypeId) constraints.push(where('reminderTypeId', '==', reminderTypeId));
    constraints.push(orderBy('date', 'desc'));

    const q = query(collection(db, 'maintenanceRecords'), ...constraints);
    return onSnapshot(q, (snapshot) => {
      const records = snapshot.docs
        .filter((item) => item.data().isDeleted !== true)
        .map((item) => mapRecord(item.id, item.data()));
      onUpdate(records);
    });
  }

  public async addMaintenanceRecord(data: MaintenanceRecordData): Promise<void> {
    const operationId = createOperationId();
    const recordRef = doc(collection(db, 'maintenanceRecords'));
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(recordRef);
      if (snapshot.exists()) {
        const existing = snapshot.data();
        if (existing.userId === this.userId && existing.createOperationId === operationId) return;
        throw new Error('Maintenance record ID already exists without this create receipt.');
      }
      transaction.set(recordRef, cleanData({
        ...data,
        userId: this.userId,
        createdAt: Timestamp.now(),
        revision: 1,
        isDeleted: false,
        createOperationId: operationId,
        lastMutationOperationId: operationId,
        lastMutationRevision: 1,
      }));
    });
  }

  public async updateMaintenanceRecord(
    recordId: string,
    updates: MaintenanceRecordUpdateData,
  ): Promise<void> {
    const operationId = createOperationId();
    const recordRef = doc(db, 'maintenanceRecords', recordId);
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(recordRef);
      if (!snapshot.exists()) throw new Error('Maintenance record does not exist.');
      const existing = snapshot.data();
      if (existing.userId !== this.userId) {
        throw new Error('You do not have permission to update this maintenance record.');
      }
      if (existing.isDeleted === true) throw new Error('Deleted maintenance records cannot be updated.');
      if (updates.vehicleId !== undefined && updates.vehicleId !== existing.vehicleId) {
        throw new Error('A maintenance record cannot be moved to a different Vehicle.');
      }
      if (existing.lastMutationOperationId === operationId) return;
      const revision = nextRevision(readRevision(existing.revision));
      const safeUpdates: Record<string, unknown> = { ...updates };
      delete safeUpdates.userId;
      delete safeUpdates.createdAt;
      delete safeUpdates.revision;
      transaction.update(recordRef, cleanData({
        ...safeUpdates,
        revision,
        updatedAt: Timestamp.now(),
        lastMutationOperationId: operationId,
        lastMutationRevision: revision,
      }));
    });
  }

  public async deleteMaintenanceRecord(recordId: string): Promise<void> {
    const operationId = createOperationId();
    const recordRef = doc(db, 'maintenanceRecords', recordId);
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(recordRef);
      if (!snapshot.exists()) return;
      const existing = snapshot.data();
      if (existing.userId !== this.userId) {
        throw new Error('You do not have permission to delete this maintenance record.');
      }
      if (existing.isDeleted === true) return;
      const revision = nextRevision(readRevision(existing.revision));
      transaction.update(recordRef, {
        isDeleted: true,
        revision,
        updatedAt: Timestamp.now(),
        lastMutationOperationId: operationId,
        lastMutationRevision: revision,
      });
    });
  }

  public async getLastMaintenanceRecord(
    vehicleId: string,
    reminderTypeId: string,
  ): Promise<MaintenanceRecord | null> {
    const q = query(
      collection(db, 'maintenanceRecords'),
      where('userId', '==', this.userId),
      where('vehicleId', '==', vehicleId),
      where('reminderTypeId', '==', reminderTypeId),
      orderBy('date', 'desc'),
    );
    const snapshot = await getDocs(q);
    const active = snapshot.docs.find((item) => item.data().isDeleted !== true);
    return active ? mapRecord(active.id, active.data()) : null;
  }
}
