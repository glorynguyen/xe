import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import { IOilChangeProvider, OilChangeData, OilChangeUpdateData } from './types';
import { oilChangesTable, LocalOilChange } from '../localDb';
import { OilChange } from '../../types';

export class IndexedDBOilChangeProvider implements IOilChangeProvider {
  constructor(private readonly userId = 'local') {}
  private subscribers: Array<(data: OilChange[]) => void> = [];
  private currentVehicleIdFilter: string | undefined;

  private async fetchAndNotify(onUpdate: (data: OilChange[]) => void, vehicleId?: string) {
    try {
      let query;
      if (vehicleId) {
        // Dexie's `where` is more efficient for filtering
        query = oilChangesTable
          .where('vehicleId')
          .equals(parseInt(vehicleId))
          .reverse()
          .sortBy('date');
      } else {
        query = oilChangesTable.orderBy('date').reverse().toArray();
      }

      const localChanges = await query;
      const formattedChanges = localChanges.filter((c) => (c.userId ?? 'local') === this.userId).map(
        (c) =>
          ({
            ...c,
            id: c.id!.toString(),
            userId: c.userId ?? 'local',
          }) as unknown as OilChange,
      );

      onUpdate(formattedChanges);
    } catch (error) {
      console.error('Error loading local oil changes:', error);
      onUpdate([]);
    }
  }

  private async notifySubscribers(vehicleId?: string) {
    const localChanges = await this.fetchOilChanges(vehicleId);
    this.subscribers.forEach((sub) => sub(localChanges));
  }

  private async fetchOilChanges(vehicleId?: string): Promise<OilChange[]> {
    try {
      let query;
      if (vehicleId) {
        query = oilChangesTable
          .where('vehicleId')
          .equals(parseInt(vehicleId))
          .reverse()
          .sortBy('date');
      } else {
        query = oilChangesTable.orderBy('date').reverse().toArray();
      }
      const localChanges = await query;
      return localChanges.filter((c) => (c.userId ?? 'local') === this.userId).map(
        (c) =>
          ({
            ...c,
            id: c.id!.toString(),
          }) as unknown as OilChange,
      );
    } catch (error) {
      console.error('Error loading local oil changes:', error);
      return [];
    }
  }

  public getOilChanges(onUpdate: (data: OilChange[]) => void, vehicleId?: string): () => void {
    this.subscribers.push(onUpdate);
    this.currentVehicleIdFilter = vehicleId;
    this.fetchAndNotify(onUpdate, vehicleId);

    // Return an unsubscribe function
    return () => {
      const index = this.subscribers.indexOf(onUpdate);
      if (index > -1) {
        this.subscribers.splice(index, 1);
      }
    };
  }

  public async addOilChange(data: OilChangeData): Promise<void> { return withIndexedDbMutationLock(async () => {
    const newOilChange: Omit<LocalOilChange, 'id'> = {
      ...data,
      vehicleId: parseInt(data.vehicleId, 10), // convert string → number
      userId: this.userId,
      createdAt: new Date(),
    };

    await oilChangesTable.add(newOilChange);
  
}); }

  public async updateOilChange(oilChangeId: string, updates: OilChangeUpdateData): Promise<void> { return withIndexedDbMutationLock(async () => {
    const idNum = parseInt(oilChangeId, 10);
    if (isNaN(idNum)) {
      throw new Error('Invalid oilChangeId for IndexedDB operation.');
    }

    const existing = await oilChangesTable.get(idNum);
    if (!existing || (existing.userId ?? 'local') !== this.userId) return;

    // Convert updates to match LocalOilChange types
    const dataToUpdate: Partial<LocalOilChange> = {};

    if (updates.date !== undefined) {
      dataToUpdate.date = updates.date;
    }

    if (updates.odometer !== undefined) {
      dataToUpdate.odometer = updates.odometer;
    }

    if (updates.notes !== undefined) {
      dataToUpdate.notes = updates.notes;
    }

    if (updates.vehicleId !== undefined) {
      dataToUpdate.vehicleId = parseInt(updates.vehicleId, 10);
    }

    await oilChangesTable.update(idNum, dataToUpdate);
  
}); }

  public async deleteOilChange(oilChangeId: string): Promise<void> { return withIndexedDbMutationLock(async () => {
    const idNum = parseInt(oilChangeId, 10);
    if (isNaN(idNum)) {
      throw new Error('Invalid oilChangeId for IndexedDB operation.');
    }
    const existing = await oilChangesTable.get(idNum);
    if (!existing || (existing.userId ?? 'local') !== this.userId) return;
    await oilChangesTable.delete(idNum);

    await this.notifySubscribers(this.currentVehicleIdFilter);
  
}); }

  public async getLastOilChange(vehicleId: string): Promise<OilChange | null> {
    const vehicleIdNum = parseInt(vehicleId, 10);
    if (isNaN(vehicleIdNum)) {
      throw new Error('Invalid vehicleId for IndexedDB operation.');
    }

    const lastChanges = await oilChangesTable
      .where('vehicleId')
      .equals(vehicleIdNum)
      .and((record) => (record.userId ?? 'local') === this.userId)
      .reverse()
      .sortBy('date');
    if (lastChanges.length === 0) {
      return null;
    }

    const lastChange = lastChanges[0];
    return {
      ...lastChange,
      id: lastChange.id!.toString(),
      userId: lastChange.userId ?? 'local',
      vehicleId: lastChange.vehicleId.toString(),
    } as unknown as OilChange;
  }
}

/*
ACTION REQUIRED: For this provider to work correctly, the Dexie schema
in `src/services/localDb.ts` needs updating so `vehicleId` is a string.

// In src/services/localDb.ts:

// 1. Update the LocalOilChange interface
export interface LocalOilChange {
  id?: number;
  vehicleId: string; // <-- MUST BE STRING
  // ... other fields
}

// 2. Update the Dexie schema version and definition
db.version(3).stores({ // Increment version
  vehicles: '&id, ...', // From previous change
  oilChanges: '++id, vehicleId, date', // Index vehicleId (string) and date
}).upgrade(tx => {
    console.log("Upgrading Dexie schema to v3 for string vehicleId in oilChanges");
});
*/
