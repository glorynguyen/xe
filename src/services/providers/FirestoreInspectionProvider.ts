import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { InspectionChecklistState, InspectionLog } from '../../types';
import { cleanData } from '../../utils/cleanData';
import localDb, { inspectionChecklistStatesTable, syncIdentityMapTable } from '../localDb';
import { materializeInspectionChecklistSnapshot, materializeInspectionLogsSnapshot } from '../inspectionSnapshotReconciliation';
import { db } from '../firebase';
import { resolveVehicleIdentity, toLocalVehicleId } from '../vehicleIdentity';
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
      let remoteSnapshot: { raw: Record<string, unknown>; visible: InspectionChecklistState | null } | null | undefined;
      let legacySnapshot: { raw: Record<string, unknown>; visible: InspectionChecklistState | null } | null | undefined;
      let materializationQueue = Promise.resolve();
      const emit = () => {
        // The canonical remote-ID document wins, including its tombstone. Only
        // fall back to the local-ID document when no canonical document exists.
        const selected = remoteSnapshot !== undefined ? remoteSnapshot : legacySnapshot;
        if (selected === undefined) return;
        onUpdate(selected?.visible
          ? { ...selected.visible, vehicleId: identity.localId }
          : null);
        if (!selected) return;
        materializationQueue = materializationQueue.then(async () => {
          if (cancelled) return;
          await materializeInspectionChecklistSnapshot(
            this.userId,
            identity.localId,
            this.stateDocId(identity.remoteId),
            identity.remoteId,
            selected.raw,
          );
        }).catch((error) => console.error('Unable to materialize Inspection checklist snapshot:', error));
      };
      const subscribe = (documentId: string, isCanonical: boolean) => onSnapshot(
        doc(db, 'inspectionChecklistStates', documentId),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (cancelled || snapshot.metadata?.fromCache) return;
          if (!snapshot.exists()) {
            if (isCanonical) remoteSnapshot = undefined;
            else legacySnapshot = null;
            emit();
            return;
          }
          const data = snapshot.data();
          const raw = {
            ...data,
            updatedAt: data.updatedAt?.toDate() || new Date(),
          } as Record<string, unknown>;
          const visible = data.isDeleted === true ? null : {
            ...data,
            id: snapshot.id,
            vehicleId: identity.localId,
            updatedAt: data.updatedAt?.toDate() || new Date(),
          } as InspectionChecklistState;
          const mapped = { raw, visible };
          if (isCanonical) remoteSnapshot = mapped;
          else legacySnapshot = mapped;
          emit();
        },
        (error) => {
          console.error('Error observing inspection checklist state:', error);
          // A transient listener error is not a deletion signal. Keep the last
          // materialized Dexie state untouched and wait for the next snapshot.
          if (!cancelled) onUpdate(null);
        },
      );
      unsubscribeRemote = subscribe(this.stateDocId(identity.remoteId), true);
      if (identity.localId !== identity.remoteId) {
        unsubscribeLegacy = subscribe(this.stateDocId(identity.localId), false);
      }
    }).catch((error) => {
      if (cancelled) return;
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
    let cancelled = false;
    const unsubscribe = onSnapshot(
      logsQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (cancelled || snapshot.metadata?.fromCache) return;
        const documents = snapshot.docs.map((logDoc) => ({
          id: logDoc.id,
          data: logDoc.data() as Record<string, unknown>,
        }));
        materializationQueue = materializationQueue.then(async () => {
          if (cancelled) return;
          await materializeInspectionLogsSnapshot(this.userId, documents);
        }).catch((error) => {
          console.error('Unable to materialize Inspection log snapshots:', error);
        });
        void Promise.all(snapshot.docs.map(async (logDoc) => {
          const data = logDoc.data();
          return toLocalVehicleId(this.userId, {
            ...data,
            id: logDoc.id,
            date: data.date?.toDate() || new Date(),
          } as InspectionLog);
        })).then((logs) => { if (!cancelled) onUpdate(logs); }).catch((error) => {
          console.error('Unable to normalize Inspection log Vehicle references:', error);
        });
      },
      (error) => {
        if (cancelled) return;
        // A listener error is not evidence that remote documents were deleted.
        console.error('Error observing inspection logs:', error);
        onUpdate([]);
      },
    );
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }

  /** Re-fetches the complete owner-scoped log set after Vehicle identities materialize. */
  public async refreshInspectionLogs(isActive: () => boolean = () => true): Promise<void> {
    const logsQuery = query(
      collection(db, 'inspectionLogs'),
      where('userId', '==', this.userId),
      orderBy('date', 'desc'),
    );
    const snapshot = await getDocs(logsQuery);
    if (!isActive() || snapshot.metadata?.fromCache) return;
    await materializeInspectionLogsSnapshot(this.userId, snapshot.docs.map((logDoc) => ({
      id: logDoc.id,
      data: logDoc.data() as Record<string, unknown>,
    })));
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
