import { withIndexedDbMutationLock } from '../indexedDbCoordination';
import { liveQuery } from 'dexie';
import { ReminderType } from '../../types';
import {
  LocalReminderType,
  reminderTypesTable,
  vehiclesTable,
  syncIdentityMapTable,
  syncOutboxTable,
} from '../localDb';
import localDb from '../localDb';
import { IReminderTypeProvider, ReminderTypeData } from './types';

function createStableId(): string {
  return crypto.randomUUID();
}

function getLocalVehicleId(vehicleId: string | number | undefined): number | undefined {
  if (vehicleId === undefined || vehicleId === '') return undefined;
  const id = Number(vehicleId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid local Vehicle ID for custom reminder type: ${vehicleId}`);
  }
  return id;
}

export class IndexedDBReminderTypeProvider implements IReminderTypeProvider {
  constructor(private readonly userId = 'local') {}

  getReminderTypes(onUpdate: (data: ReminderType[]) => void, vehicleId?: string): () => void {
    const subscription = liveQuery(() => reminderTypesTable.toArray()).subscribe({
      next: (localTypes) => {
        let types = localTypes
          .filter((type) => !type.isCustom || (type.userId ?? 'local') === this.userId)
          .map(this.mapToReminderType);
        if (vehicleId) {
          types = types.filter(
            (type) => !type.vehicleId || type.vehicleId.toString() === vehicleId.toString(),
          );
        }
        onUpdate(types);
      },
      error: (error) => {
        console.error('Error observing reminder types:', error);
      },
    });

    return () => subscription.unsubscribe();
  }

  async getAll(vehicleId?: string): Promise<ReminderType[]> {
    const localTypes = await reminderTypesTable.toArray();
    const types = localTypes
      .filter((type) => !type.isCustom || (type.userId ?? 'local') === this.userId)
      .map(this.mapToReminderType);
    if (vehicleId) {
      return types.filter(
        (type) => !type.vehicleId || type.vehicleId.toString() === vehicleId.toString(),
      );
    }
    return types;
  }

  async getById(id: string): Promise<ReminderType | null> {
    const localType = await reminderTypesTable.get(id);
    return localType &&
      (!localType.isCustom || (localType.userId ?? 'local') === this.userId)
      ? this.mapToReminderType(localType)
      : null;
  }

  private async getVehicleDependency(vehicleId: string | number | undefined): Promise<{
    remoteVehicleId?: string;
    dependsOnOperationIds: string[];
  }> {
    const localVehicleId = getLocalVehicleId(vehicleId);
    if (localVehicleId === undefined) {
      return { dependsOnOperationIds: [] };
    }

    const vehicle = await vehiclesTable.get(localVehicleId);
    if (!vehicle || (vehicle.userId ?? 'local') !== this.userId) {
      throw new Error('The custom reminder type must reference a Vehicle owned by this account.');
    }

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals([this.userId, 'vehicle', String(localVehicleId)])
      .first();
    if (!identity?.remoteId) {
      throw new Error(
        `Vehicle ${localVehicleId} has no remote identity; refusing to enqueue a reminder type without a valid parent reference.`,
      );
    }

    const previousVehicleOperations = await syncOutboxTable
      .where('[userId+entityType+localId+sequence]')
      .between(
        [this.userId, 'vehicle', String(localVehicleId), 0],
        [this.userId, 'vehicle', String(localVehicleId), Number.MAX_SAFE_INTEGER],
      )
      .toArray();
    const pendingVehicleOperations = previousVehicleOperations.filter(
      (operation) => operation.status !== 'acknowledged',
    );
    if (pendingVehicleOperations.some((operation) => operation.operationType === 'delete')) {
      throw new Error('Cannot create or update a custom reminder type for a Vehicle pending deletion.');
    }

    return {
      remoteVehicleId: identity.remoteId,
      dependsOnOperationIds: pendingVehicleOperations.map((operation) => operation.operationId),
    };
  }

  private async getPendingTypeDependencies(localId: string): Promise<string[]> {
    const previousOperations = await syncOutboxTable
      .where('[userId+entityType+localId+sequence]')
      .between(
        [this.userId, 'reminderType', localId, 0],
        [this.userId, 'reminderType', localId, Number.MAX_SAFE_INTEGER],
      )
      .toArray();
    return previousOperations
      .filter((operation) => operation.status !== 'acknowledged')
      .map((operation) => operation.operationId);
  }

  private buildRemotePayload(
    type: LocalReminderType,
    remoteVehicleId?: string,
  ): Record<string, unknown> {
    return {
      userId: this.userId,
      name: type.name,
      ...(type.icon !== undefined ? { icon: type.icon } : {}),
      isCustom: true,
      ...(remoteVehicleId ? { vehicleId: remoteVehicleId } : {}),
      ...(type.defaultIntervalKm !== undefined
        ? { defaultIntervalKm: type.defaultIntervalKm }
        : {}),
      ...(type.defaultIntervalDays !== undefined
        ? { defaultIntervalDays: type.defaultIntervalDays }
        : {}),
    };
  }

  async create(typeData: ReminderTypeData): Promise<string> { return withIndexedDbMutationLock(async () => {
    const idBase = typeData.name.toLowerCase().replace(/\s+/g, '-');

    if (this.userId === 'local' || !typeData.isCustom) {
      const existing = await reminderTypesTable.get(idBase);
      if (existing) {
        if (typeData.isCustom) {
          const newId = `${idBase}-${Date.now()}`;
          await reminderTypesTable.add({ id: newId, ...typeData, userId: this.userId });
          return newId;
        }
        return idBase;
      }
      await reminderTypesTable.add({ id: idBase, ...typeData, userId: this.userId });
      return idBase;
    }

    let localId = idBase;
    await localDb.transaction(
      'rw',
      [reminderTypesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const [existingType, existingIdentity] = await Promise.all([
          reminderTypesTable.get(localId),
          syncIdentityMapTable
            .where('[userId+entityType+localId]')
            .equals([this.userId, 'reminderType', localId])
            .first(),
        ]);
        if (existingType || existingIdentity) {
          localId = `${idBase}-${Date.now()}-${createStableId().slice(0, 8)}`;
          const [duplicateType, duplicateIdentity] = await Promise.all([
            reminderTypesTable.get(localId),
            syncIdentityMapTable
              .where('[userId+entityType+localId]')
              .equals([this.userId, 'reminderType', localId])
              .first(),
          ]);
          if (duplicateType || duplicateIdentity) {
            throw new Error(`A custom reminder type with ID ${localId} already exists.`);
          }
        }

        const now = new Date();
        const localType: LocalReminderType = {
          id: localId,
          ...typeData,
          isCustom: true,
          userId: this.userId,
        };
        const vehicleDependency = await this.getVehicleDependency(localType.vehicleId);
        const remoteId = createStableId();

        await reminderTypesTable.add(localType);
        await syncIdentityMapTable.add({
          userId: this.userId,
          entityType: 'reminderType',
          localId,
          remoteId,
          createdAt: now,
          updatedAt: now,
        });
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'reminderType',
          localId,
          remoteId,
          operationType: 'create',
          payload: this.buildRemotePayload(localType, vehicleDependency.remoteVehicleId),
          dependsOnOperationIds: vehicleDependency.dependsOnOperationIds,
          createdAt: now,
          status: 'pending',
          attemptCount: 0,
        });
      },
    );
    return localId;
  
}); }

  async update(id: string, updates: Partial<ReminderTypeData>): Promise<void> { return withIndexedDbMutationLock(async () => {
    if (this.userId === 'local') {
      const existing = await reminderTypesTable.get(id);
      if (existing?.isCustom && (existing.userId ?? 'local') === this.userId) {
        await reminderTypesTable.update(id, updates);
      }
      return;
    }

    await localDb.transaction(
      'rw',
      [reminderTypesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const existing = await reminderTypesTable.get(id);
        if (!existing?.isCustom || (existing.userId ?? 'local') !== this.userId) return;

        if (
          updates.vehicleId !== undefined &&
          String(updates.vehicleId ?? '') !== String(existing.vehicleId ?? '')
        ) {
          throw new Error('A custom reminder type cannot be moved to a different Vehicle.');
        }

        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'reminderType', id])
          .first();
        if (!identity?.remoteId) {
          throw new Error(
            `Custom reminder type ${id} has no remote identity; refusing to enqueue an unsafe update.`,
          );
        }

        if (updates.isCustom !== undefined && updates.isCustom !== true) {
          throw new Error('Custom reminder types must remain custom.');
        }

        const updatedType: LocalReminderType = {
          ...existing,
          ...updates,
          isCustom: true,
          userId: this.userId,
        };
        const vehicleDependency = await this.getVehicleDependency(updatedType.vehicleId);
        const previousTypeDependencies = await this.getPendingTypeDependencies(id);
        const dependencies = Array.from(
          new Set([...previousTypeDependencies, ...vehicleDependency.dependsOnOperationIds]),
        );

        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'reminderType',
          localId: id,
          remoteId: identity.remoteId,
          operationType: 'update',
          payload: this.buildRemotePayload(updatedType, vehicleDependency.remoteVehicleId),
          dependsOnOperationIds: dependencies,
          createdAt: new Date(),
          status: 'pending',
          attemptCount: 0,
        });
        await reminderTypesTable.update(id, updates);
      },
    );
  
}); }

  async delete(id: string): Promise<void> { return withIndexedDbMutationLock(async () => {
    if (this.userId === 'local') {
      const existing = await reminderTypesTable.get(id);
      if (existing?.isCustom && (existing.userId ?? 'local') === this.userId) {
        await reminderTypesTable.delete(id);
      }
      return;
    }

    await localDb.transaction(
      'rw',
      [reminderTypesTable, vehiclesTable, syncIdentityMapTable, syncOutboxTable],
      async () => {
        const existing = await reminderTypesTable.get(id);
        if (!existing?.isCustom || (existing.userId ?? 'local') !== this.userId) return;

        const identity = await syncIdentityMapTable
          .where('[userId+entityType+localId]')
          .equals([this.userId, 'reminderType', id])
          .first();
        if (!identity?.remoteId) {
          throw new Error(
            `Custom reminder type ${id} has no remote identity; refusing to enqueue an unsafe delete.`,
          );
        }

        const vehicleDependency = await this.getVehicleDependency(existing.vehicleId);
        const typeDependencies = await this.getPendingTypeDependencies(id);
        const dependencies = Array.from(
          new Set([...typeDependencies, ...vehicleDependency.dependsOnOperationIds]),
        );
        await syncOutboxTable.add({
          operationId: createStableId(),
          userId: this.userId,
          entityType: 'reminderType',
          localId: id,
          remoteId: identity.remoteId,
          operationType: 'delete',
          payload: vehicleDependency.remoteVehicleId
            ? { vehicleId: vehicleDependency.remoteVehicleId }
            : null,
          dependsOnOperationIds: dependencies,
          createdAt: new Date(),
          status: 'pending',
          attemptCount: 0,
        });
        await reminderTypesTable.delete(id);
      },
    );
  
}); }

  private mapToReminderType(localType: LocalReminderType): ReminderType {
    return {
      id: localType.id!,
      name: localType.name,
      icon: localType.icon,
      isCustom: localType.isCustom,
      vehicleId: localType.vehicleId?.toString(),
      defaultIntervalKm: localType.defaultIntervalKm,
      defaultIntervalDays: localType.defaultIntervalDays,
    };
  }
}
