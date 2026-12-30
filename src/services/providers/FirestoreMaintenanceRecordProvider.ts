import Dexie, { liveQuery } from 'dexie';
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
  type Transaction,
} from 'firebase/firestore';
import { db } from '../firebase';
import { MaintenanceRecord, ReceiptPhotoRef } from '../../types';
import {
  IMaintenanceRecordProvider,
  MaintenanceRecordData,
  MaintenanceRecordUpdateData,
} from './types';
import { cleanData } from '../../utils/cleanData';
import { resolveVehicleIdentity, toLocalVehicleId } from '../vehicleIdentity';
import { syncIdentityMapTable } from '../localDb';
import { materializeMaintenanceRecordSnapshot } from '../maintenanceRecordSnapshotReconciliation';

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

function createReceiptPhotoIntentId(
  operationId: string,
  photoId: string,
  action: 'upload' | 'delete',
): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(photoId)) {
    throw new Error('Invalid receipt photo ID.');
  }
  return `${operationId}_${photoId}_${action}`;
}

function enqueueReceiptPhotoIntents(
  transaction: Transaction,
  operationId: string,
  recordId: string,
  userId: string,
  photos: ReceiptPhotoRef[],
  action: 'upload' | 'delete',
  revision: number,
  createdAt: ReturnType<typeof Timestamp.now>,
): void {
  const uniquePhotoIds = Array.from(new Set(photos.map((photo) => photo.id)));

  for (const photoId of uniquePhotoIds) {
    const jobId = createReceiptPhotoIntentId(operationId, photoId, action);
    const intentRef = doc(collection(db, 'receiptPhotoJobs'), jobId);
    transaction.set(intentRef, {
      jobId,
      userId,
      maintenanceRecordId: recordId,
      photoId,
      action,
      status: 'pending',
      attemptCount: 0,
      operationId,
      recordRevision: revision,
      createdAt,
    });
  }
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
    materializeOnly = false,
  ): () => void {
    let unsubscribe = () => {};
    let stopVehicleIdentityObserver = () => {};
    let cancelled = false;
    let materializationQueue = Promise.resolve();
    let latestDocuments: Array<{ id: string; data: DocumentData }> = [];
    let hasServerSnapshot = false;

    // A child snapshot can arrive before this device has materialized its
    // parent Vehicle identity. Keep the latest server-confirmed snapshot and
    // retry it when a Vehicle identity is added to this Dexie account.
    const scheduleMaterialization = () => {
      if (cancelled || !hasServerSnapshot) return;
      materializationQueue = materializationQueue.then(async () => {
        if (cancelled) return;
        const documents = latestDocuments;
        const result = await materializeMaintenanceRecordSnapshot(this.userId, documents);
        if (result.skippedInvalid > 0) {
          console.warn(`Skipped ${result.skippedInvalid} invalid Maintenance Record snapshot(s).`);
        }
        if (!materializeOnly) {
          const visibleRecords = await Promise.all(documents
            .filter((item) => item.data.isDeleted !== true)
            .map(async (item) => toLocalVehicleId(
              this.userId,
              mapRecord(item.id, item.data),
            )));
          if (!cancelled) onUpdate(visibleRecords);
        }
      }).catch((error) => {
        console.error('Unable to process Maintenance Record snapshots:', error);
      });
    };

    let listenerStarted = false;
    let listenerStarting = false;
    const startFirestoreListener = async () => {
      if (cancelled || listenerStarted || listenerStarting) return;
      listenerStarting = true;
      try {
        const identity = vehicleId
          ? await resolveVehicleIdentity(this.userId, vehicleId)
          : null;
        if (cancelled) return;
        const constraints: QueryConstraint[] = [where('userId', '==', this.userId)];
        if (identity) constraints.push(where('vehicleId', '==', identity.remoteId));
        if (reminderTypeId) {
          const reminderIdentity = await syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'reminderType', reminderTypeId])
            .first();
          // Built-in IDs are stable across local and remote stores. Custom IDs
          // must cross the boundary through the durable identity map.
          const remoteReminderTypeId = reminderIdentity?.remoteId ?? reminderTypeId;
          constraints.push(where('reminderTypeId', '==', remoteReminderTypeId));
        }
        constraints.push(orderBy('date', 'desc'));
        const q = query(collection(db, 'maintenanceRecords'), ...constraints);
        if (cancelled) return;
        listenerStarted = true;
        unsubscribe = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          latestDocuments = snapshot.docs.map((item) => ({ id: item.id, data: item.data() }));
          hasServerSnapshot = true;
          // Firestore may deliver a newer snapshot while an earlier IndexedDB
          // transaction is still running. Serialize materialization so an older
          // callback cannot finish last and overwrite newer local state.
          scheduleMaterialization();
        });
      } catch (error) {
        if (cancelled) return;
        if (vehicleId) {
          // A filtered listener cannot be constructed until this device has a
          // verified local/remote identity. The Dexie observer below retries
          // setup when the parent Vehicle is materialized.
          console.warn('Waiting for the Maintenance Record Vehicle identity:', error);
          return;
        }
        console.error('Unable to initialize Maintenance Record snapshots:', error);
        onUpdate([]);
      } finally {
        listenerStarting = false;
      }
    };

    const vehicleIdentitySubscription = liveQuery(() =>
      syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .between(
          [this.userId, 'vehicle', Dexie.minKey],
          [this.userId, 'vehicle', Dexie.maxKey],
        )
        .toArray(),
    ).subscribe({
      next: () => {
        scheduleMaterialization();
        void startFirestoreListener();
      },
      error: (error) => console.error('Unable to observe Vehicle identity mappings:', error),
    });
    stopVehicleIdentityObserver = () => vehicleIdentitySubscription.unsubscribe();
    void startFirestoreListener();

    return () => {
      cancelled = true;
      unsubscribe();
      stopVehicleIdentityObserver();
    };
  }

  public async addMaintenanceRecord(data: MaintenanceRecordData): Promise<void> {
    const identity = await resolveVehicleIdentity(this.userId, data.vehicleId);
    const remoteData = { ...data, vehicleId: identity.remoteId };
    const operationId = createOperationId();
    const recordRef = doc(collection(db, 'maintenanceRecords'));
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(recordRef);
      if (snapshot.exists()) {
        const existing = snapshot.data();
        if (existing.userId === this.userId && existing.createOperationId === operationId) return;
        throw new Error('Maintenance record ID already exists without this create receipt.');
      }
      const createdAt = Timestamp.now();
      transaction.set(recordRef, cleanData({
        ...remoteData,
        userId: this.userId,
        createdAt,
        revision: 1,
        isDeleted: false,
        createOperationId: operationId,
        lastMutationOperationId: operationId,
        lastMutationRevision: 1,
      }));
      enqueueReceiptPhotoIntents(
        transaction,
        operationId,
        recordRef.id,
        this.userId,
        data.receiptPhotos ?? [],
        'upload',
        1,
        createdAt,
      );
    });
  }

  public async updateMaintenanceRecord(
    recordId: string,
    updates: MaintenanceRecordUpdateData,
  ): Promise<void> {
    const remoteVehicleId = updates.vehicleId !== undefined
      ? (await resolveVehicleIdentity(this.userId, updates.vehicleId)).remoteId
      : undefined;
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
      if (remoteVehicleId !== undefined && remoteVehicleId !== existing.vehicleId) {
        throw new Error('A maintenance record cannot be moved to a different Vehicle.');
      }
      if (existing.lastMutationOperationId === operationId) return;
      const revision = nextRevision(readRevision(existing.revision));
      const safeUpdates: Record<string, unknown> = { ...updates };
      if (remoteVehicleId !== undefined) safeUpdates.vehicleId = remoteVehicleId;
      delete safeUpdates.userId;
      delete safeUpdates.createdAt;
      delete safeUpdates.revision;
      const updatedAt = Timestamp.now();
      transaction.update(recordRef, cleanData({
        ...safeUpdates,
        revision,
        updatedAt,
        lastMutationOperationId: operationId,
        lastMutationRevision: revision,
      }));
      if (updates.receiptPhotos !== undefined) {
        const previousPhotos = (existing.receiptPhotos ?? []) as ReceiptPhotoRef[];
        const previousIds = new Set(previousPhotos.map((photo) => photo.id));
        const nextPhotos = updates.receiptPhotos ?? [];
        const nextIds = new Set(nextPhotos.map((photo) => photo.id));
        enqueueReceiptPhotoIntents(
          transaction,
          operationId,
          recordRef.id,
          this.userId,
          nextPhotos.filter((photo) => !previousIds.has(photo.id)),
          'upload',
          revision,
          updatedAt,
        );
        enqueueReceiptPhotoIntents(
          transaction,
          operationId,
          recordRef.id,
          this.userId,
          previousPhotos.filter((photo) => !nextIds.has(photo.id)),
          'delete',
          revision,
          updatedAt,
        );
      }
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
      const updatedAt = Timestamp.now();
      transaction.update(recordRef, {
        isDeleted: true,
        revision,
        updatedAt,
        lastMutationOperationId: operationId,
        lastMutationRevision: revision,
      });
      enqueueReceiptPhotoIntents(
        transaction,
        operationId,
        recordRef.id,
        this.userId,
        (existing.receiptPhotos ?? []) as ReceiptPhotoRef[],
        'delete',
        revision,
        updatedAt,
      );
    });
  }

  public async getLastMaintenanceRecord(
    vehicleId: string,
    reminderTypeId: string,
  ): Promise<MaintenanceRecord | null> {
    const identity = await resolveVehicleIdentity(this.userId, vehicleId);
    const q = query(
      collection(db, 'maintenanceRecords'),
      where('userId', '==', this.userId),
      where('vehicleId', '==', identity.remoteId),
      where('reminderTypeId', '==', reminderTypeId),
      orderBy('date', 'desc'),
    );
    const snapshot = await getDocs(q);
    const active = snapshot.docs.find((item) => item.data().isDeleted !== true);
    return active ? toLocalVehicleId(this.userId, mapRecord(active.id, active.data())) : null;
  }
}
