import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { InspectionChecklistState, InspectionLog } from '../../types';
import { cleanData } from '../../utils/cleanData';
import localDb, { inspectionChecklistStatesTable, inspectionLogsTable, syncIdentityMapTable } from '../localDb';
import { materializeInspectionChecklistSnapshot, materializeInspectionLogsSnapshot } from '../inspectionSnapshotReconciliation';
import { db } from '../firebase';
import { resolveVehicleIdentity } from '../vehicleIdentity';
import { IInspectionProvider, InspectionLogData } from './types';

export class FirestoreInspectionProvider implements IInspectionProvider {
  private userId: string;

  constructor(userId: string) {
    if (!userId) {
      throw new Error('FirestoreInspectionProvider requires a user ID.');
    }
    this.userId = userId;
  }

  public getChecklistState(
    vehicleId: string,
    onUpdate: (state: InspectionChecklistState | null) => void,
  ): () => void {
    let unsubscribeRemote = () => {};
    let unsubscribeLegacy = () => {};
    let cancelled = false;
    void resolveVehicleIdentity(this.userId, vehicleId).then((identity) => {
      if (cancelled) return;
      let remoteSnapshot: Record<string, unknown> | null | undefined;
      let legacySnapshot: Record<string, unknown> | null | undefined;
      let materializationQueue = Promise.resolve();
      const emit = () => {
        // The canonical remote-ID document wins, including its tombstone. Only
        // fall back to the local-ID document when no canonical document exists.
        const selected = remoteSnapshot !== undefined ? remoteSnapshot : legacySnapshot;
        if (selected === undefined) return;
        materializationQueue = materializationQueue.then(async () => {
          await materializeInspectionChecklistSnapshot(
            this.userId,
            identity.localId,
            this.stateDocId(identity.remoteId),
            identity.remoteId,
            selected,
          );
          const localState = await inspectionChecklistStatesTable.get(identity.localId);
          onUpdate(localState && (localState.userId ?? 'local') === this.userId
            ? {
                id: this.stateDocId(identity.remoteId),
                userId: this.userId,
                vehicleId: identity.localId,
                checkedItems: localState.checkedItems,
                updatedAt: localState.updatedAt,
              }
            : null);
        }).catch((error) => console.error('Unable to materialize Inspection checklist snapshot:', error));
      };
      const subscribe = (documentId: string, isCanonical: boolean) => onSnapshot(
        doc(db, 'inspectionChecklistStates', documentId),
        (snapshot) => {
          if (!snapshot.exists()) {
            if (isCanonical) remoteSnapshot = undefined;
            else legacySnapshot = null;
            emit();
            return;
          }
          const data = snapshot.data();
          const mapped = {
            ...data,
            id: snapshot.id,
            vehicleId: identity.localId,
            updatedAt: data.updatedAt?.toDate() || new Date(),
          } as Record<string, unknown>;
          if (isCanonical) remoteSnapshot = mapped;
          else legacySnapshot = mapped;
          emit();
        },
        (error) => {
          console.error('Error observing inspection checklist state:', error);
          // A transient listener error is not a deletion signal. Keep the last
          // materialized Dexie state untouched and wait for the next snapshot.
        },
      );
      unsubscribeRemote = subscribe(this.stateDocId(identity.remoteId), true);
      if (identity.localId !== identity.remoteId) {
        unsubscribeLegacy = subscribe(this.stateDocId(identity.localId), false);
      }
    }).catch((error) => {
      console.error('Unable to resolve inspection Vehicle identity:', error);
      onUpdate(null);
    });
    return () => {
      cancelled = true;
      unsubscribeRemote();
      unsubscribeLegacy();
    };
  }

  public async saveChecklistState(
    vehicleId: string,
    checkedItems: Record<string, boolean>,
  ): Promise<void> {
    const vehicleIdentity = await resolveVehicleIdentity(this.userId, vehicleId);
    const remoteVehicleId = vehicleIdentity.remoteId;
    const stateRef = doc(db, 'inspectionChecklistStates', this.stateDocId(remoteVehicleId));
    const updatedAt = new Date();
    await setDoc(
      stateRef,
      cleanData({
        userId: this.userId,
        vehicleId: remoteVehicleId,
        checkedItems,
        isDeleted: false,
        updatedAt: Timestamp.fromDate(updatedAt),
      }),
      { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt'] },
    );

    // Keep the same-device IndexedDB cache coherent while online. If the user
    // later goes offline, the provider can enqueue an update/upsert from this state.
    await localDb.transaction('rw', [inspectionChecklistStatesTable, syncIdentityMapTable], async () => {
      const vehicleIdentity = await syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([this.userId, 'vehicle', remoteVehicleId])
        .first();
      // Online vehicle IDs are remote IDs; Dexie Inspection rows are keyed by
      // the local numeric Vehicle ID. Never write a remote ID into that key.
      if (!vehicleIdentity) return;
      const localVehicleId = vehicleIdentity.localId;
      await inspectionChecklistStatesTable.put({
        userId: this.userId,
        vehicleId: localVehicleId,
        checkedItems,
        updatedAt,
      });
      const identity = await syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .equals([this.userId, 'inspectionChecklistState', localVehicleId])
        .first();
      if (identity) {
        await syncIdentityMapTable.update(identity.id!, { remoteId: this.stateDocId(remoteVehicleId), updatedAt });
      } else {
        await syncIdentityMapTable.add({
          userId: this.userId,
          entityType: 'inspectionChecklistState',
          localId: localVehicleId,
          remoteId: this.stateDocId(remoteVehicleId),
          createdAt: updatedAt,
          updatedAt,
        });
      }
    });
  }

  public async clearChecklistState(vehicleId: string): Promise<void> {
    const vehicleIdentity = await resolveVehicleIdentity(this.userId, vehicleId);
    const remoteVehicleId = vehicleIdentity.remoteId;
    const deletedAt = new Date();
    // Keep a timestamped tombstone instead of physically removing the deterministic
    // document. A delayed create retry must be able to observe and respect this delete.
    await setDoc(
      doc(db, 'inspectionChecklistStates', this.stateDocId(remoteVehicleId)),
      cleanData({
        userId: this.userId,
        vehicleId: remoteVehicleId,
        checkedItems: {},
        isDeleted: true,
        updatedAt: Timestamp.fromDate(deletedAt),
      }),
      { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt'] },
    );
    // Preserve the identity mapping so a subsequent offline save can upsert the
    // deterministic document after this online delete.
    await localDb.transaction('rw', [inspectionChecklistStatesTable, syncIdentityMapTable], async () => {
      const vehicleIdentity = await syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([this.userId, 'vehicle', remoteVehicleId])
        .first();
      if (vehicleIdentity) {
        await inspectionChecklistStatesTable.delete(vehicleIdentity.localId);
      }
    });
  }

  public getInspectionLogs(onUpdate: (logs: InspectionLog[]) => void): () => void {
    const logsQuery = query(
      collection(db, 'inspectionLogs'),
      where('userId', '==', this.userId),
      orderBy('date', 'desc'),
    );
    let materializationQueue = Promise.resolve();

    return onSnapshot(
      logsQuery,
      (snapshot) => {
        const documents = snapshot.docs.map((logDoc) => ({
          id: logDoc.id,
          data: logDoc.data() as Record<string, unknown>,
        }));
        materializationQueue = materializationQueue.then(async () => {
          await materializeInspectionLogsSnapshot(this.userId, documents);
          const localLogs = await inspectionLogsTable.where('userId').equals(this.userId).toArray();
          onUpdate(localLogs.map((log) => ({
            ...log,
            id: log.id,
            userId: log.userId ?? this.userId,
          } as InspectionLog)).sort((a, b) => b.date.getTime() - a.date.getTime()));
        }).catch((error) => {
          console.error('Unable to materialize Inspection log snapshots:', error);
        });
      },
      (error) => {
        // A listener error is not evidence that remote documents were deleted.
        console.error('Error observing inspection logs:', error);
      },
    );
  }

  public async addInspectionLog(log: InspectionLogData): Promise<void> {
    const identity = await resolveVehicleIdentity(this.userId, log.vehicleId);
    const remoteLog = { ...log, vehicleId: identity.remoteId };
    const logRef = doc(db, 'inspectionLogs', log.id);
    await setDoc(
      logRef,
      cleanData({
        ...remoteLog,
        userId: this.userId,
        date: Timestamp.fromDate(log.date),
      }),
    );
  }

  public async deleteInspectionLog(logId: string): Promise<void> {
    await deleteDoc(doc(db, 'inspectionLogs', logId));
  }

  private stateDocId(vehicleId: string): string {
    return `${this.userId}_${vehicleId}`;
  }
}
