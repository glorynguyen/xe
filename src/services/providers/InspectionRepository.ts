import { InspectionChecklistState, InspectionLog, AuthUser } from '../../types';
import { IndexedDBInspectionProvider } from './IndexedDBInspectionProvider';
import { IInspectionProvider, InspectionLogData } from './types';

export function getInspectionProvider(
  user: AuthUser | null,
  _isOffline?: boolean,
): IInspectionProvider {
  // Authenticated Inspection UI always reads and mutates Dexie. Firestore is
  // a one-way snapshot source owned by the App-level Inspection sync runtime.
  return new IndexedDBInspectionProvider(user?.uid ?? 'local');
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
