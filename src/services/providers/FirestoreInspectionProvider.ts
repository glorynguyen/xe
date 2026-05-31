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
    await setDoc(
      stateRef,
      cleanData({
        userId: this.userId,
        vehicleId,
        checkedItems,
        updatedAt: Timestamp.now(),
      }),
      { merge: true },
    );
  }

  public async clearChecklistState(vehicleId: string): Promise<void> {
    await deleteDoc(doc(db, 'inspectionChecklistStates', this.stateDocId(vehicleId)));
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
