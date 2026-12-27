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
import localDb, { inspectionChecklistStatesTable, syncIdentityMapTable } from '../localDb';
import { db } from '../firebase';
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
    const stateRef = doc(db, 'inspectionChecklistStates', this.stateDocId(vehicleId));

    return onSnapshot(
      stateRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          onUpdate(null);
          return;
        }

        const data = snapshot.data();
        if (data.isDeleted === true) {
          onUpdate(null);
          return;
        }
        onUpdate({
          ...data,
          id: snapshot.id,
          updatedAt: data.updatedAt?.toDate() || new Date(),
        } as InspectionChecklistState);
      },
      (error) => {
        console.error('Error observing inspection checklist state:', error);
        onUpdate(null);
      },
    );
  }

  public async saveChecklistState(
    vehicleId: string,
    checkedItems: Record<string, boolean>,
  ): Promise<void> {
    const stateRef = doc(db, 'inspectionChecklistStates', this.stateDocId(vehicleId));
    const updatedAt = new Date();
    await setDoc(
      stateRef,
      cleanData({
        userId: this.userId,
        vehicleId,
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
        .equals([this.userId, 'vehicle', vehicleId])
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
        await syncIdentityMapTable.update(identity.id!, { remoteId: this.stateDocId(vehicleId), updatedAt });
      } else {
        await syncIdentityMapTable.add({
          userId: this.userId,
          entityType: 'inspectionChecklistState',
          localId: localVehicleId,
          remoteId: this.stateDocId(vehicleId),
          createdAt: updatedAt,
          updatedAt,
        });
      }
    });
  }

  public async clearChecklistState(vehicleId: string): Promise<void> {
    const deletedAt = new Date();
    // Keep a timestamped tombstone instead of physically removing the deterministic
    // document. A delayed create retry must be able to observe and respect this delete.
    await setDoc(
      doc(db, 'inspectionChecklistStates', this.stateDocId(vehicleId)),
      cleanData({
        userId: this.userId,
        vehicleId,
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
        .equals([this.userId, 'vehicle', vehicleId])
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
        const logs = snapshot.docs.map((logDoc) => {
          const data = logDoc.data();
          return {
            ...data,
            id: logDoc.id,
            date: data.date?.toDate() || new Date(),
          } as InspectionLog;
        });
        onUpdate(logs);
      },
      (error) => {
        console.error('Error observing inspection logs:', error);
        onUpdate([]);
      },
    );
  }

  public async addInspectionLog(log: InspectionLogData): Promise<void> {
    const logRef = doc(db, 'inspectionLogs', log.id);
    await setDoc(
      logRef,
      cleanData({
        ...log,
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
