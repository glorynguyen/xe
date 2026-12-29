import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import { liveQuery } from 'dexie';
import localDb, {
  LocalVehicleDocument,
  vehicleDocumentsTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
} from '../localDb';
import { VehicleDocument, VehicleDocumentType } from '../../types';
import { IVehicleDocumentProvider, VehicleDocumentData, VehicleDocumentUpdateData } from './types';

function createStableId(): string {
  return crypto.randomUUID();
}

function parseLocalVehicleId(vehicleId: string): string {
  const id = Number(vehicleId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid Vehicle document parent ID: ${vehicleId}`);
  }
  return String(id);
}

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
      next: (docs) => onUpdate(docs),
      error: (error) => console.error('Error observing vehicle documents in IndexedDB:', error),
    });

    return () => subscription.unsubscribe();
  }

  private async getRemoteVehicleReference(
    localVehicleId: string,
  ): Promise<{ remoteVehicleId: string; dependencies: string[] }> {
    const vehicleId = parseLocalVehicleId(localVehicleId);
    const vehicle = await vehiclesTable.get(Number(vehicleId));
    if (!vehicle || (vehicle.userId ?? 'local') !== this.userId) {
      throw new Error('The document must reference a Vehicle owned by this account.');
    }

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([this.userId, 'vehicle', vehicleId])
      .first();
    if (!identity?.remoteId) {
      throw new Error(`Vehicle ${vehicleId} has no remote identity; refusing to enqueue a document mutation.`);
    }

    const operations = await syncOutboxTable
      .where('userId')
      .equals(this.userId)
      .filter((operation) => operation.entityType === 'vehicle' && operation.localId === vehicleId)
      .toArray();
    const pending = operations.filter((operation) => operation.status !== 'acknowledged');
    if (pending.some((operation) => operation.operationType === 'delete')) {
      throw new Error('Cannot write a document for a Vehicle pending deletion.');
    }
    return {
      remoteVehicleId: identity.remoteId,
      dependencies: pending.map((operation) => operation.operationId),
    };
  }

  private buildRemotePayload(
    record: LocalVehicleDocument,
    remoteVehicleId: string,
  ): Record<string, unknown> {
    return {
      userId: this.userId,
      vehicleId: remoteVehicleId,
      type: record.type,
      title: record.title,
      ...(record.provider !== undefined ? { provider: record.provider } : {}),
      ...(record.policyNumber !== undefined ? { policyNumber: record.policyNumber } : {}),
      ...(record.issueDate !== undefined ? { issueDate: record.issueDate } : {}),
      expiryDate: record.expiryDate,
      ...(record.cost !== undefined ? { cost: record.cost } : {}),
      ...(record.currency !== undefined ? { currency: record.currency } : {}),
      ...(record.notes !== undefined ? { notes: record.notes } : {}),
      ...(record.receiptPhotos !== undefined ? { receiptPhotos: record.receiptPhotos } : {}),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  public async addVehicleDocument(data: VehicleDocumentData): Promise<void> { return withIndexedDbMutationLock(async () => {
    const now = new Date();
    const localRecord: Omit<LocalVehicleDocument, 'id'> = {
      ...data,
      vehicleId:
        this.userId === 'local' ? data.vehicleId : parseLocalVehicleId(data.vehicleId),
      userId: this.userId,
      createdAt: now,
      updatedAt: now,
    };

    if (this.userId === 'local') {
      await vehicleDocumentsTable.add({ ...localRecord, id: createStableId() });
      return;
    }

    await localDb.transaction(
      'rw',
      [vehicleDocumentsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const reference = await this.getRemoteVehicleReference(localRecord.vehicleId);
        const id = createStableId();
        const persisted: LocalVehicleDocument = { ...localRecord, id };
        await vehicleDocumentsTable.add(persisted);
        await syncIdentityMapTable.add({
          userId: this.userId,
          entityType: 'vehicleDocument',
          localId: id,
          remoteId: id,
          createdAt: now,
          updatedAt: now,
        });
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'vehicleDocument',
          localId: id,
          remoteId: id,
          operationType: 'create',
          payload: this.buildRemotePayload(persisted, reference.remoteVehicleId),
          dependsOnOperationIds: reference.dependencies,
          createdAt: now,
          status: 'pending',
          attemptCount: 0,
        });
      },
    );
  
}); }

  public async updateVehicleDocument(
    id: string,
    updates: VehicleDocumentUpdateData,
  ): Promise<void> { return withIndexedDbMutationLock(async () => {
    if (this.userId === 'local') {
      const existing = await vehicleDocumentsTable.get(id);
      if (!existing || (existing.userId ?? 'local') !== this.userId) return;
      await vehicleDocumentsTable.update(id, { ...updates, updatedAt: new Date() });
      return;
    }

    await localDb.transaction(
      'rw',
      [vehicleDocumentsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const existing = await vehicleDocumentsTable.get(id);
        if (!existing || (existing.userId ?? 'local') !== this.userId) return;
        if (updates.vehicleId !== undefined && parseLocalVehicleId(updates.vehicleId) !== existing.vehicleId) {
          throw new Error('A Vehicle document cannot be moved to a different Vehicle.');
        }
        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'vehicleDocument', id])
          .first();
        if (!identity?.remoteId) {
          throw new Error(`Vehicle document ${id} has no remote identity; refusing an unsafe update.`);
        }
        const reference = await this.getRemoteVehicleReference(existing.vehicleId);
        const { vehicleId: _vehicleId, ...rest } = updates;
        const updated: LocalVehicleDocument = { ...existing, ...rest, updatedAt: new Date() };
        const previous = await syncOutboxTable
          .where('userId')
          .equals(this.userId)
          .filter((operation) => operation.entityType === 'vehicleDocument' && operation.localId === id)
          .toArray();
        const dependencies = Array.from(new Set([
          ...previous.filter((op) => op.status !== 'acknowledged').map((op) => op.operationId),
          ...reference.dependencies,
        ]));
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'vehicleDocument',
          localId: id,
          remoteId: identity.remoteId,
          operationType: 'update',
          payload: this.buildRemotePayload(updated, reference.remoteVehicleId),
          baseRevision: (identity.remoteRevision ?? 0) +
            previous.filter((op) => op.status !== 'acknowledged').length,
          dependsOnOperationIds: dependencies,
          createdAt: updated.updatedAt,
          status: 'pending',
          attemptCount: 0,
        });
        await vehicleDocumentsTable.update(id, { ...rest, updatedAt: updated.updatedAt });
      },
    );
  
}); }

  public async deleteVehicleDocument(id: string): Promise<void> { return withIndexedDbMutationLock(async () => {
    if (this.userId === 'local') {
      const existing = await vehicleDocumentsTable.get(id);
      if (existing && (existing.userId ?? 'local') === this.userId) {
        await vehicleDocumentsTable.delete(id);
      }
      return;
    }

    await localDb.transaction(
      'rw',
      [vehicleDocumentsTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const existing = await vehicleDocumentsTable.get(id);
        if (!existing || (existing.userId ?? 'local') !== this.userId) return;
        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'vehicleDocument', id])
          .first();
        if (!identity?.remoteId) {
          throw new Error(`Vehicle document ${id} has no remote identity; refusing an unsafe delete.`);
        }
        const reference = await this.getRemoteVehicleReference(existing.vehicleId);
        const previous = await syncOutboxTable
          .where('userId')
          .equals(this.userId)
          .filter((operation) => operation.entityType === 'vehicleDocument' && operation.localId === id)
          .toArray();
        const dependencies = Array.from(new Set([
          ...previous.filter((op) => op.status !== 'acknowledged').map((op) => op.operationId),
          ...reference.dependencies,
        ]));
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'vehicleDocument',
          localId: id,
          remoteId: identity.remoteId,
          operationType: 'delete',
          payload: { vehicleId: reference.remoteVehicleId },
          baseRevision: (identity.remoteRevision ?? 0) +
            previous.filter((op) => op.status !== 'acknowledged').length,
          dependsOnOperationIds: dependencies,
          createdAt: new Date(),
          status: 'pending',
          attemptCount: 0,
        });
        await vehicleDocumentsTable.delete(id);
      },
    );
  
}); }

  private mapToVehicleDocument(doc: LocalVehicleDocument): VehicleDocument {
    return {
      ...doc,
      type: doc.type as VehicleDocumentType,
      userId: doc.userId ?? 'local',
    };
  }
}
