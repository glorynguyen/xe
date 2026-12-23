import { liveQuery } from 'dexie';
import { vehicleDocumentsTable, LocalVehicleDocument } from '../localDb';
import { VehicleDocument, VehicleDocumentType } from '../../types';
import { IVehicleDocumentProvider, VehicleDocumentData, VehicleDocumentUpdateData } from './types';

export class IndexedDBVehicleDocumentProvider implements IVehicleDocumentProvider {
  constructor(private readonly userId = 'local') {}
  public getVehicleDocuments(
    onUpdate: (data: VehicleDocument[]) => void,
    vehicleId?: string,
  ): () => void {
    const subscription = liveQuery(async () => {
      const records = vehicleId
        ? await vehicleDocumentsTable.where('vehicleId').equals(vehicleId).toArray()
        : await vehicleDocumentsTable.toArray();

      return records
        .filter((record) => (record.userId ?? 'local') === this.userId)
        .map(this.mapToVehicleDocument)
        .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());
    }).subscribe({
      next: (docs) => {
        onUpdate(docs);
      },
      error: (error) => {
        console.error('Error observing vehicle documents in IndexedDB:', error);
      },
    });

    return () => subscription.unsubscribe();
  }

  public async addVehicleDocument(data: VehicleDocumentData): Promise<void> {
    const now = new Date();
    await vehicleDocumentsTable.add({
      ...data,
      id: crypto.randomUUID(),
      userId: this.userId,
      createdAt: now,
      updatedAt: now,
    });
  }

  public async updateVehicleDocument(
    id: string,
    updates: VehicleDocumentUpdateData,
  ): Promise<void> {
    const existing = await vehicleDocumentsTable.get(id);
    if (!existing || (existing.userId ?? 'local') !== this.userId) return;
    await vehicleDocumentsTable.update(id, {
      ...updates,
      updatedAt: new Date(),
    });
  }

  public async deleteVehicleDocument(id: string): Promise<void> {
    const existing = await vehicleDocumentsTable.get(id);
    if (existing && (existing.userId ?? 'local') === this.userId) await vehicleDocumentsTable.delete(id);
  }

  private mapToVehicleDocument(doc: LocalVehicleDocument): VehicleDocument {
    return {
      ...doc,
      type: doc.type as VehicleDocumentType,
      userId: doc.userId ?? 'local',
    };
  }
}
