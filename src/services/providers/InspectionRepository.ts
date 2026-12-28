import { InspectionChecklistState, InspectionLog, AuthUser } from '../../types';
import { FirestoreInspectionProvider } from './FirestoreInspectionProvider';
import { IndexedDBInspectionProvider } from './IndexedDBInspectionProvider';
import { IInspectionProvider, InspectionLogData } from './types';

export function getInspectionProvider(
  user: AuthUser | null,
  _isOffline = false,
): IInspectionProvider {
  // Connectivity controls replication timing, never the UI's persistence source.
  // All reads and writes go through Dexie; Firestore is observed by the App-owned mirror.
  if (user) return new IndexedDBInspectionProvider(user.uid);
  return new IndexedDBInspectionProvider('local');
}

export class InspectionRepository {
  constructor(private provider: IInspectionProvider) {}

  subscribeChecklistState(
    vehicleId: string,
    onUpdate: (state: InspectionChecklistState | null) => void,
  ): () => void {
    return this.provider.getChecklistState(vehicleId, onUpdate);
  }

  saveChecklistState(vehicleId: string, checkedItems: Record<string, boolean>): Promise<void> {
    return this.provider.saveChecklistState(vehicleId, checkedItems);
  }

  clearChecklistState(vehicleId: string): Promise<void> {
    return this.provider.clearChecklistState(vehicleId);
  }

  subscribeInspectionLogs(onUpdate: (logs: InspectionLog[]) => void): () => void {
    return this.provider.getInspectionLogs(onUpdate);
  }

  addInspectionLog(log: InspectionLogData): Promise<void> {
    return this.provider.addInspectionLog(log);
  }

  deleteInspectionLog(logId: string): Promise<void> {
    return this.provider.deleteInspectionLog(logId);
  }
}
