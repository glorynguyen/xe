import {
  collection,
  serverTimestamp,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { InspectionChecklistState, InspectionLog } from '../../types';
import { cleanData } from '../../utils/cleanData';
import localDb, { inspectionChecklistStatesTable, syncIdentityMapTable } from '../localDb';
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
      let remoteSnapshot: InspectionChecklistState | null | undefined;
      let legacySnapshot: InspectionChecklistState | null | undefined;
      const emit = () => {
        // The canonical remote-ID document wins, including its tombstone. Only
        // fall back to the local-ID document when no canonical document exists.
        const selected = remoteSnapshot !== undefined ? remoteSnapshot : legacySnapshot;
        onUpdate(selected ? { ...selected, vehicleId: identity.localId } : null);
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
          const mapped = data.isDeleted === true ? null : {
            ...data,
            id: snapshot.id,
            vehicleId: identity.localId,
            updatedAt: data.updatedAt?.toDate() || new Date(),
          } as InspectionChecklistState;
          if (isCanonical) remoteSnapshot = mapped;
          else legacySnapshot = mapped;
          emit();
        },
        (error) => {
          console.error('Error observing inspection checklist state:', error);
          if (isCanonical) remoteSnapshot = null;
          else legacySnapshot = null;
          emit();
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

    return onSnapshot(
      logsQuery,
      (snapshot) => {
        const activeDocuments = snapshot.docs.filter((logDoc) => logDoc.data().isDeleted !== true);
        void Promise.all(activeDocuments.map(async (logDoc) => {
          const data = logDoc.data();
          const mapped = {
            ...data,
            id: logDoc.id,
            date: data.date?.toDate() || new Date(),
          } as InspectionLog;
          return toLocalVehicleId(this.userId, mapped);
        })).then(onUpdate).catch((error) => {
          console.error('Unable to normalize inspection log Vehicle references:', error);
          onUpdate([]);
        });
      },
      (error) => {
        console.error('Error observing inspection logs:', error);
        onUpdate([]);
      },
    );
  }

  public async addInspectionLog(log: InspectionLogData): Promise<void> {
    const identity = await resolveVehicleIdentity(this.userId, log.vehicleId);
    const remoteLog = { ...log, vehicleId: identity.remoteId };
    const logRef = doc(db, 'inspectionLogs', log.id);
    const operationId = crypto.randomUUID();
    await setDoc(
      logRef,
      cleanData({
        ...remoteLog,
        userId: this.userId,
        date: Timestamp.fromDate(log.date),
        isDeleted: false,
        updatedAt: serverTimestamp(),
        createOperationId: operationId,
        lastMutationOperationId: operationId,
      }),
    );
  }

  public async deleteInspectionLog(logId: string): Promise<void> {
    await updateDoc(doc(db, 'inspectionLogs', logId), cleanData({
      isDeleted: true,
      updatedAt: serverTimestamp(),
      lastMutationOperationId: crypto.randomUUID(),
    }));
  }

  private stateDocId(vehicleId: string): string {
    return `${this.userId}_${vehicleId}`;
  }
}
