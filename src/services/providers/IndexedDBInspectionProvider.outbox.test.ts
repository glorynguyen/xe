import { afterEach, describe, expect, test } from 'vitest';
import {
  inspectionChecklistStatesTable, inspectionLogsTable, syncIdentityMapTable, syncOutboxTable, vehiclesTable,
} from '../localDb';
import { IndexedDBInspectionProvider } from './IndexedDBInspectionProvider';

describe('IndexedDBInspectionProvider checklist tombstone ordering', () => {
  afterEach(async () => Promise.all([
    inspectionChecklistStatesTable.clear(), inspectionLogsTable.clear(), syncIdentityMapTable.clear(),
    syncOutboxTable.clear(), vehiclesTable.clear(),
  ]));

  async function seed() {
    const date = new Date('2026-01-01T00:00:00.000Z');
    await vehiclesTable.add({
      id: 7, userId: 'user-1', nickname: 'Car', createdAt: date, updatedAt: date,
    });
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'vehicle', localId: '7', remoteId: 'vehicle-cloud',
      createdAt: date, updatedAt: date,
    });
    await inspectionChecklistStatesTable.put({
      userId: 'user-1', vehicleId: '7', checkedItems: { brakes: true }, updatedAt: date,
    });
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionChecklistState', localId: '7',
      remoteId: 'user-1_vehicle-cloud', remoteRevision: date.getTime(),
      remoteDeleted: false, createdAt: date, updatedAt: date,
    });
  }

  test('creates a first account checklist upsert without an existing checklist identity', async () => {
    await vehiclesTable.add({
      id: 7, userId: 'user-1', nickname: 'Car', createdAt: new Date(), updatedAt: new Date(),
    });
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'vehicle', localId: '7', remoteId: 'vehicle-cloud',
      createdAt: new Date(), updatedAt: new Date(),
    });
    const provider = new IndexedDBInspectionProvider('user-1');

    await provider.saveChecklistState('7', { brakes: true });
    const operations = await syncOutboxTable.where('entityType')
      .equals('inspectionChecklistState')
      .filter((operation) => operation.userId === 'user-1' && operation.localId === '7')
      .toArray();
    expect(operations).toHaveLength(1);
    expect(operations[0].operationType).toBe('create');
    expect(operations[0].payload).toMatchObject({
      userId: 'user-1', vehicleId: 'vehicle-cloud', checkedItems: { brakes: true },
    });
    expect(await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionChecklistState', '7']).first())
      .toMatchObject({ remoteSource: 'canonical', remoteDeleted: false });
  });

  test('orders checklist work after pending Vehicle creation', async () => {
    await seed();
    await syncOutboxTable.add({
      userId: 'user-1', operationId: 'vehicle-create-7', entityType: 'vehicle',
      localId: '7', remoteId: 'vehicle-cloud', operationType: 'create',
      payload: { userId: 'user-1', id: 'vehicle-cloud' },
      createdAt: new Date('2026-01-02T00:00:00.000Z'), status: 'pending', attemptCount: 0,
    });
    const provider = new IndexedDBInspectionProvider('user-1');
    await provider.saveChecklistState('7', { brakes: false });
    const checklistOperation = await syncOutboxTable.where('entityType')
      .equals('inspectionChecklistState')
      .filter((operation) => operation.userId === 'user-1' && operation.localId === '7')
      .first();
    expect(checklistOperation?.dependsOnOperationIds).toContain('vehicle-create-7');
  });

  test('does not enqueue checklist work while Vehicle deletion is pending', async () => {
    await seed();
    await syncOutboxTable.add({
      userId: 'user-1', operationId: 'vehicle-delete-7', entityType: 'vehicle',
      localId: '7', remoteId: 'vehicle-cloud', operationType: 'delete',
      payload: { userId: 'user-1', id: 'vehicle-cloud' },
      createdAt: new Date(), status: 'pending', attemptCount: 0,
    });
    const provider = new IndexedDBInspectionProvider('user-1');
    await expect(provider.saveChecklistState('7', { brakes: false }))
      .rejects.toThrow(/pending deletion/i);
    expect(await syncOutboxTable.where('entityType')
      .equals('inspectionChecklistState')
      .toArray()).toHaveLength(0);
  });

  test('clears guest checklist state without creating account outbox work', async () => {
    await inspectionChecklistStatesTable.put({
      vehicleId: 'guest-7', checkedItems: { brakes: true }, updatedAt: new Date(),
    });
    const provider = new IndexedDBInspectionProvider();
    await provider.clearChecklistState('guest-7');
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('guest-7').first()).toBeUndefined();
    expect(await syncOutboxTable.where('entityType').equals('inspectionChecklistState').toArray()).toHaveLength(0);
  });

  test('delete intent is newer than prior cloud revision and its own remote tombstone remains applicable', async () => {
    await seed();
    const provider = new IndexedDBInspectionProvider('user-1');
    await provider.clearChecklistState('7');

    const deleteOperation = await syncOutboxTable.where('entityType').equals('inspectionChecklistState').first();
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+localId]').equals(['user-1', 'inspectionChecklistState', '7']).first();
    expect(deleteOperation?.operationType).toBe('delete');
    expect(deleteOperation?.createdAt.getTime()).toBeGreaterThan(identity?.updatedAt.getTime() ?? 0);
    expect(deleteOperation?.createdAt.getTime()).toBeGreaterThan(new Date('2026-01-01T00:00:00.000Z').getTime());
    expect(identity?.remoteDeleted).toBe(true);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toBeUndefined();

    await provider.saveChecklistState('7', { brakes: false });
    const allInspectionOperations = await syncOutboxTable.where('entityType')
      .equals('inspectionChecklistState')
      .toArray();
    const operations = allInspectionOperations.filter(
      (operation) => operation.userId === 'user-1' && operation.localId === '7',
    );
    const upserts = operations.filter((operation) => operation.operationType !== 'delete');
    const upsert = upserts[upserts.length - 1];
    expect(upsert, JSON.stringify(allInspectionOperations)).toBeDefined();
    const nextIdentity = await syncIdentityMapTable
      .where('[userId+entityType+localId]').equals(['user-1', 'inspectionChecklistState', '7']).first();
    expect(upsert!.createdAt.getTime()).toBeGreaterThan(deleteOperation!.createdAt.getTime());
    expect(nextIdentity?.remoteDeleted).toBe(false);
    expect((await inspectionChecklistStatesTable.where('vehicleId').equals('7').first())?.checkedItems).toEqual({ brakes: false });
  });
  test('enqueues a local-first Inspection log with Vehicle creation dependency', async () => {
    await seed();
    await syncOutboxTable.add({
      userId: 'user-1', operationId: 'vehicle-create-7', entityType: 'vehicle',
      localId: '7', remoteId: 'vehicle-cloud', operationType: 'create',
      payload: { userId: 'user-1', id: 'vehicle-cloud' },
      createdAt: new Date('2026-01-02T00:00:00.000Z'), status: 'pending', attemptCount: 0,
    });
    const provider = new IndexedDBInspectionProvider('user-1');
    const log = {
      id: 'inspection-log-1', userId: 'user-1', vehicleId: '7', vehicleName: 'Car',
      date: new Date('2026-01-03T00:00:00.000Z'), itemCount: 3, totalItems: 8,
    };
    await provider.addInspectionLog(log);
    expect(await inspectionLogsTable.get(log.id)).toMatchObject({
      userId: 'user-1', vehicleId: '7', itemCount: 3, totalItems: 8,
    });
    expect(await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionLog', log.id]).first()).toMatchObject({
        remoteId: log.id, remoteDeleted: undefined,
      });
    const operation = await syncOutboxTable.where('[userId+entityType+localId+sequence]')
      .between(['user-1', 'inspectionLog', log.id, 0], ['user-1', 'inspectionLog', log.id, Number.MAX_SAFE_INTEGER])
      .first();
    expect(operation).toMatchObject({
      operationType: 'create', remoteId: log.id, dependsOnOperationIds: ['vehicle-create-7'],
      payload: { userId: 'user-1', vehicleId: 'vehicle-cloud', itemCount: 3, totalItems: 8 },
    });
  });

  test('deletes an Inspection log locally and queues a dependent remote delete', async () => {
    await seed();
    await inspectionLogsTable.add({
      id: 'inspection-log-2', userId: 'user-1', vehicleId: '7', vehicleName: 'Car',
      date: new Date('2026-01-03T00:00:00.000Z'), itemCount: 3, totalItems: 8,
    });
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionLog', localId: 'inspection-log-2',
      remoteId: 'inspection-log-cloud', createdAt: new Date(), updatedAt: new Date(),
    });
    await syncOutboxTable.add({
      userId: 'user-1', operationId: 'vehicle-create-7', entityType: 'vehicle',
      localId: '7', remoteId: 'vehicle-cloud', operationType: 'create',
      payload: { userId: 'user-1', id: 'vehicle-cloud' },
      createdAt: new Date(), status: 'pending', attemptCount: 0,
    });
    await syncOutboxTable.add({
      userId: 'user-1', operationId: 'inspection-log-create', entityType: 'inspectionLog',
      localId: 'inspection-log-2', remoteId: 'inspection-log-cloud', operationType: 'create',
      payload: { userId: 'user-1', vehicleId: 'vehicle-cloud' },
      createdAt: new Date(), status: 'pending', attemptCount: 0,
    });

    const provider = new IndexedDBInspectionProvider('user-1');
    await provider.deleteInspectionLog('inspection-log-2');

    expect(await inspectionLogsTable.get('inspection-log-2')).toBeUndefined();
    expect(await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionLog', 'inspection-log-2']).first())
      .toMatchObject({ remoteDeleted: true });
    const operations = await syncOutboxTable.where('[userId+entityType+localId+sequence]')
      .between(['user-1', 'inspectionLog', 'inspection-log-2', 0], ['user-1', 'inspectionLog', 'inspection-log-2', Number.MAX_SAFE_INTEGER])
      .toArray();
    const deletion = operations.find((operation) => operation.operationType === 'delete');
    expect(deletion?.dependsOnOperationIds).toEqual(expect.arrayContaining([
      'vehicle-create-7', 'inspection-log-create',
    ]));
    expect(deletion?.payload).toEqual({ vehicleId: 'vehicle-cloud' });
  });

  test('keeps guest Inspection log mutations local without creating outbox entries', async () => {
    const provider = new IndexedDBInspectionProvider();
    const log = {
      id: 'guest-log', userId: 'local', vehicleId: 'guest-vehicle', vehicleName: 'Guest car',
      date: new Date(), itemCount: 1, totalItems: 2,
    };
    await provider.addInspectionLog(log);
    expect(await inspectionLogsTable.get(log.id)).toMatchObject({ userId: 'local' });
    await provider.deleteInspectionLog(log.id);
    expect(await inspectionLogsTable.get(log.id)).toBeUndefined();
    expect(await syncOutboxTable.where('entityType').equals('inspectionLog').toArray()).toHaveLength(0);
  });

  test('rejects duplicate local Inspection log IDs and refuses deleting logs without cloud identity', async () => {
    await seed();
    await inspectionLogsTable.add({
      id: 'duplicate-log', userId: 'user-1', vehicleId: '7', vehicleName: 'Car',
      date: new Date(), itemCount: 1, totalItems: 2,
    });
    const provider = new IndexedDBInspectionProvider('user-1');
    await expect(provider.addInspectionLog({
      id: 'duplicate-log', userId: 'user-1', vehicleId: '7', vehicleName: 'Car',
      date: new Date(), itemCount: 1, totalItems: 2,
    })).rejects.toThrow(/already exists locally/i);
    await expect(provider.deleteInspectionLog('duplicate-log'))
      .rejects.toThrow(/no remote identity/i);
    expect(await inspectionLogsTable.get('duplicate-log')).toBeDefined();
  });

});
