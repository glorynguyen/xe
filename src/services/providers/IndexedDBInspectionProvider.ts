import { liveQuery } from 'dexie';
import { InspectionChecklistState, InspectionLog } from '../../types';
import {
  inspectionChecklistStatesTable,
  inspectionLogsTable,
  LocalInspectionChecklistState,
  LocalInspectionLog,
} from '../localDb';
import { IInspectionProvider, InspectionLogData } from './types';

export class IndexedDBInspectionProvider implements IInspectionProvider {
  public getChecklistState(
    vehicleId: string,
    onUpdate: (state: InspectionChecklistState | null) => void,
  ): () => void {
    const subscription = liveQuery(() => inspectionChecklistStatesTable.get(vehicleId)).subscribe({
      next: (localState) => {
        onUpdate(localState ? this.mapToChecklistState(localState) : null);
      },
      error: (error) => {
        console.error('Error observing local inspection checklist state:', error);
        onUpdate(null);
      },
    });

    return () => subscription.unsubscribe();
  }

  public async saveChecklistState(
    vehicleId: string,
    checkedItems: Record<string, boolean>,
  ): Promise<void> {
    await inspectionChecklistStatesTable.put({
      vehicleId,
      checkedItems,
      updatedAt: new Date(),
    });
  }

  public async clearChecklistState(vehicleId: string): Promise<void> {
    await inspectionChecklistStatesTable.delete(vehicleId);
  }

  public getInspectionLogs(onUpdate: (logs: InspectionLog[]) => void): () => void {
    const subscription = liveQuery(() =>
      inspectionLogsTable.orderBy('date').reverse().toArray(),
    ).subscribe({
      next: (localLogs) => {
        onUpdate(localLogs.map(this.mapToInspectionLog));
      },
      error: (error) => {
        console.error('Error observing local inspection logs:', error);
        onUpdate([]);
      },
    });

    return () => subscription.unsubscribe();
  }

  public async addInspectionLog(log: InspectionLogData): Promise<void> {
    await inspectionLogsTable.add({
      id: log.id,
      vehicleId: log.vehicleId,
      vehicleName: log.vehicleName,
      date: log.date,
      itemCount: log.itemCount,
      totalItems: log.totalItems,
    });
  }

  public async deleteInspectionLog(logId: string): Promise<void> {
    await inspectionLogsTable.delete(logId);
  }

  private mapToChecklistState(local: LocalInspectionChecklistState): InspectionChecklistState {
    return {
      id: local.vehicleId,
      userId: 'local',
      vehicleId: local.vehicleId,
      checkedItems: local.checkedItems,
      updatedAt: local.updatedAt,
    };
  }

  private mapToInspectionLog(local: LocalInspectionLog): InspectionLog {
    return {
      id: local.id?.toString() || '',
      userId: 'local',
      vehicleId: local.vehicleId,
      vehicleName: local.vehicleName,
      date: local.date,
      itemCount: local.itemCount,
      totalItems: local.totalItems,
    };
  }
}
