import { InspectionChecklistState, InspectionLog, AuthUser } from '../../types';
import { FirestoreInspectionProvider } from './FirestoreInspectionProvider';
import { IndexedDBInspectionProvider } from './IndexedDBInspectionProvider';
import { IInspectionProvider, InspectionLogData } from './types';

const localProvider = new IndexedDBInspectionProvider();

export function getInspectionProvider(
  user: AuthUser | null,
  isOffline: boolean,
): IInspectionProvider {
  if (user && !isOffline) {
    return new FirestoreInspectionProvider(user.uid);
  }

  return localProvider;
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
