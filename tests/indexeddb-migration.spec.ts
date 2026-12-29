import { expect, test } from '@playwright/test';

test('upgrades a real v10 IndexedDB database without losing data or account ownership', async ({ page }) => {
  // Seed the v10 database on the app's origin before loading any application code.
  // This prevents the app's eager Dexie access from racing the legacy fixture creation.
  await page.route('**/*', async (route) => {
    if (route.request().isNavigationRequest()) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head></head><body></body></html>',
      });
      return;
    }
    await route.continue();
  });
  await page.goto('/');

  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('OilReminderDB', 100);

      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        const definitions: Array<[string, string, boolean, string[]]> = [
          ['vehicles', 'id', true, ['nickname', 'model', 'year', 'oilChangeIntervalKm', 'oilChangeIntervalDays', 'createdAt', 'updatedAt']],
          ['oilChanges', 'id', true, ['vehicleId', 'date', 'odometer', 'notes', 'createdAt']],
          ['maintenanceRecords', 'id', true, ['vehicleId', 'reminderTypeId', 'date', 'odometer', 'cost', 'currency', 'notes', 'createdAt']],
          ['reminderTypes', 'id', true, ['name', 'isCustom', 'vehicleId', 'defaultIntervalKm', 'defaultIntervalDays']],
          ['receiptPhotos', 'id', false, ['size', 'createdAt']],
          ['inspectionChecklistStates', 'vehicleId', false, ['updatedAt']],
          ['inspectionLogs', 'id', false, ['vehicleId', 'date']],
          ['fuelRecords', 'id', false, ['userId', 'vehicleId', 'date', 'odometer', 'createdAt']],
          ['parts', 'id', false, ['userId', 'vehicleId', 'name', 'partNumber', 'quantity', 'updatedAt']],
          ['vehicleDocuments', 'id', false, ['vehicleId', 'type', 'expiryDate', 'updatedAt']],
        ];

        for (const [name, keyPath, autoIncrement, indexes] of definitions) {
          const store = db.createObjectStore(name, { keyPath, autoIncrement });
          for (const index of indexes) store.createIndex(index, index, { unique: false });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(
          ['vehicles', 'oilChanges', 'maintenanceRecords', 'reminderTypes', 'receiptPhotos', 'inspectionChecklistStates', 'inspectionLogs', 'fuelRecords', 'parts', 'vehicleDocuments'],
          'readwrite',
        );

        tx.objectStore('vehicles').add({ nickname: 'Legacy vehicle', createdAt: new Date(), updatedAt: new Date() });
        tx.objectStore('vehicles').add({ id: 100, userId: 'account-a', nickname: 'Account vehicle', createdAt: new Date(), updatedAt: new Date() });
        tx.objectStore('oilChanges').add({ vehicleId: 1, date: new Date(), odometer: 1000, createdAt: new Date() });
        tx.objectStore('maintenanceRecords').add({ vehicleId: 1, reminderTypeId: 'oil-change', date: new Date(), odometer: 1000, createdAt: new Date() });
        tx.objectStore('reminderTypes').add({ name: 'Legacy type', isCustom: true });
        tx.objectStore('receiptPhotos').add({ id: 'legacy-photo', size: 12, createdAt: new Date() });
        tx.objectStore('inspectionChecklistStates').add({ vehicleId: 'legacy-vehicle', checkedItems: {}, updatedAt: new Date() });
        tx.objectStore('inspectionLogs').add({ id: 'legacy-log', vehicleId: 'legacy-vehicle', date: new Date() });
        tx.objectStore('fuelRecords').add({ id: 'legacy-fuel', vehicleId: 'legacy-vehicle', date: new Date(), odometer: 1000, createdAt: new Date() });
        tx.objectStore('parts').add({ id: 'legacy-part', vehicleId: 'legacy-vehicle', name: 'Filter', quantity: 1, updatedAt: new Date() });
        tx.objectStore('vehicleDocuments').add({ id: 'legacy-document', vehicleId: 'legacy-vehicle', type: 'insurance', expiryDate: new Date(), updatedAt: new Date() });

        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('Legacy database seed transaction aborted'));
      };
    });
  });

  // Keep the blank document loaded: importing the database module directly isolates
  // the schema upgrade from unrelated application startup and migration side effects.
  await page.unroute('**/*');

  const result = await page.evaluate(async () => {
    const readRawReceiptPhotos = async () => {
      const connection = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('OilReminderDB');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      try {
        return await new Promise<Array<{ id: string; size: number }>>((resolve, reject) => {
          const transaction = connection.transaction('receiptPhotos', 'readonly');
          const request = transaction.objectStore('receiptPhotos').getAll();
          let rows: Array<{ id: string; size: number }> = [];

          request.onsuccess = () => {
            rows = request.result;
          };
          request.onerror = () => reject(request.error);
          transaction.oncomplete = () => resolve(rows);
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error ?? new Error('Receipt photo read transaction aborted'));
        });
      } finally {
        connection.close();
      }
    };

    // Capture the browser's native IndexedDB view before Dexie opens/upgrades it.
    const receiptPhotosBeforeDexie = await readRawReceiptPhotos();
    const modulePath = '/src/services/localDb.ts';
    const localDb = await import(/* @vite-ignore */ modulePath);
    const database = localDb.default;
    if (!database) throw new Error('Expected localDb.ts to export the Dexie database as its default export');

    // Explicitly open Dexie before taking the post-migration snapshot. Reading
    // database.tables/verno does not open the connection; the first table query
    // would otherwise trigger the upgrade and make this checkpoint misleading.
    await database.open();
    const receiptPhotosImmediatelyAfterDexieOpen = await readRawReceiptPhotos();
    const databaseStateImmediatelyAfterDexieOpen = await new Promise<{
      version: number;
      stores: string[];
      receiptPhotoCount: number;
      vehicleCount: number;
    }>((resolve, reject) => {
      const request = indexedDB.open('OilReminderDB');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const connection = request.result;
        const storeNames = Array.from(connection.objectStoreNames);
        const transaction = connection.transaction(storeNames, 'readonly');
        const receiptPhotosRequest = transaction.objectStore('receiptPhotos').count();
        const vehiclesRequest = transaction.objectStore('vehicles').count();
        let receiptPhotoCount = 0;
        let vehicleCount = 0;
        receiptPhotosRequest.onsuccess = () => { receiptPhotoCount = receiptPhotosRequest.result; };
        vehiclesRequest.onsuccess = () => { vehicleCount = vehiclesRequest.result; };
        transaction.oncomplete = () => {
          resolve({ version: connection.version, stores: storeNames, receiptPhotoCount, vehicleCount });
          connection.close();
        };
        transaction.onerror = () => {
          connection.close();
          reject(transaction.error);
        };
        transaction.onabort = () => {
          connection.close();
          reject(transaction.error ?? new Error('Database state snapshot transaction aborted'));
        };
      };
    });

    const tableNames = [
      'vehiclesTable',
      'receiptPhotosTable',
      'oilChangesTable',
      'maintenanceRecordsTable',
      'reminderTypesTable',
      'inspectionChecklistStatesTable',
      'inspectionLogsTable',
      'fuelRecordsTable',
      'partsTable',
      'vehicleDocumentsTable',
      'receiptPhotoJobsTable',
    ];
    const records: Record<string, Array<Record<string, unknown>>> = {};
    const receiptPhotoSnapshotsByTable: Record<string, Array<{ id: string; size: number }>> = {};
    for (const name of tableNames) {
      records[name] = await localDb[name].toArray();
      receiptPhotoSnapshotsByTable[name] = await readRawReceiptPhotos();
    }

    const receiptPhotosAfterTableReads = await readRawReceiptPhotos();

    const schema = database.tables.map((table: { name: string; schema: { indexes: Array<{ name: string }> } }) => ({
      name: table.name,
      indexes: table.schema.indexes.map((index) => index.name),
    }));
    const migrationIdentityCount = await localDb.syncIdentityMapTable.count();
    const migrationOutboxCount = await localDb.syncOutboxTable.count();
    const receiptPhotoJobCount = await localDb.receiptPhotoJobsTable.count();

    let rollbackObserved = false;
    try {
      await database.transaction('rw', localDb.vehiclesTable, async () => {
        await localDb.vehiclesTable.add({
          nickname: 'must-rollback',
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        throw new Error('intentional rollback');
      });
    } catch {
      rollbackObserved = true;
    }
    const rolledBackCount = await localDb.vehiclesTable.where('nickname').equals('must-rollback').count();

    const receiptPhotosAfterRollback = await readRawReceiptPhotos();

    return {
      version: database.verno,
      records,
      schema,
      migrationIdentityCount,
      migrationOutboxCount,
      receiptPhotoJobCount,
      rollbackObserved,
      rolledBackCount,
      receiptPhotosBeforeDexie,
      receiptPhotosImmediatelyAfterDexieOpen,
      databaseStateImmediatelyAfterDexieOpen,
      receiptPhotosAfterTableReads,
      receiptPhotoSnapshotsByTable,
      receiptPhotosAfterRollback,
    };
  });

  expect(result.version).toBe(17);
  expect(result.migrationIdentityCount).toBe(0);
  expect(result.migrationOutboxCount).toBe(0);
  expect(result.receiptPhotoJobCount).toBe(0);
  expect(result.schema.find((store: { name: string }) => store.name === 'receiptPhotoJobs')?.indexes).toEqual(
    expect.arrayContaining(['jobId', 'userId', 'photoId', 'action', 'status', 'createdAt', 'nextAttemptAt', '[userId+status+createdAt]', '[userId+photoId+action]']),
  );
  expect(result.schema.find((store: { name: string }) => store.name === 'syncOutbox')?.indexes).toEqual(
    expect.arrayContaining(['[userId+status]', '[userId+status+createdAt]', '[userId+entityType+localId+sequence]']),
  );
  expect(result.records.vehiclesTable).toEqual(expect.arrayContaining([
    expect.objectContaining({ nickname: 'Legacy vehicle', userId: 'local' }),
    expect.objectContaining({ id: 100, nickname: 'Account vehicle', userId: 'account-a' }),
  ]));

  expect(result.receiptPhotosBeforeDexie).toEqual([
    expect.objectContaining({ id: 'legacy-photo', size: 12 }),
  ]);
  expect(
    result.receiptPhotosImmediatelyAfterDexieOpen,
    `receiptPhotos immediately after Dexie opens; database state: ${JSON.stringify(result.databaseStateImmediatelyAfterDexieOpen)}`,
  ).toEqual([
    expect.objectContaining({ id: 'legacy-photo', size: 12 }),
  ]);
  expect(result.receiptPhotosAfterTableReads, `receiptPhotos after Dexie table reads; snapshots: ${JSON.stringify(result.receiptPhotoSnapshotsByTable)}`).toEqual([
    expect.objectContaining({ id: 'legacy-photo', size: 12 }),
  ]);
  expect(result.receiptPhotosAfterRollback, 'receiptPhotos after transaction rollback').toEqual([
    expect.objectContaining({ id: 'legacy-photo', size: 12 }),
  ]);
  expect(result.records.receiptPhotosTable).toEqual([
    expect.objectContaining({ id: 'legacy-photo', size: 12 }),
  ]);

  for (const tableName of [
    'oilChangesTable',
    'maintenanceRecordsTable',
    'reminderTypesTable',
    'inspectionChecklistStatesTable',
    'inspectionLogsTable',
    'fuelRecordsTable',
    'partsTable',
    'vehicleDocumentsTable',
  ]) {
    expect(result.records[tableName][0]).toEqual(expect.objectContaining({ userId: 'local' }));
  }

  const scopedStores = [
    'vehicles',
    'oilChanges',
    'maintenanceRecords',
    'reminderTypes',
    'inspectionChecklistStates',
    'inspectionLogs',
    'fuelRecords',
    'parts',
    'vehicleDocuments',
  ];
  for (const storeName of scopedStores) {
    expect(result.schema.find((store: { name: string }) => store.name === storeName)?.indexes).toContain('userId');
  }

  expect(result.rollbackObserved).toBe(true);
  expect(result.rolledBackCount).toBe(0);
  expect(result.schema.find((store: { name: string }) => store.name === 'receiptPhotos')?.indexes).not.toContain('userId');
});


test('upgrades a real v11 database with account-scoped sync and lease schema', async ({ page }) => {
  // Seed the exact v11 schema before importing application code so Dexie cannot
  // open the database before the legacy fixture is ready.
  await page.route('**/*', async (route) => {
    if (route.request().isNavigationRequest()) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head></head><body></body></html>',
      });
      return;
    }
    await route.continue();
  });
  await page.goto('/');

  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('OilReminderDB', 110);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        const definitions: Array<[string, string, boolean, string[]]> = [
          ['vehicles', 'id', true, ['userId', 'nickname', 'model', 'year', 'oilChangeIntervalKm', 'oilChangeIntervalDays', 'createdAt', 'updatedAt']],
          ['oilChanges', 'id', true, ['userId', 'vehicleId', 'date', 'odometer', 'notes', 'createdAt']],
          ['maintenanceRecords', 'id', true, ['userId', 'vehicleId', 'reminderTypeId', 'date', 'odometer', 'cost', 'currency', 'notes', 'createdAt']],
          ['reminderTypes', 'id', true, ['userId', 'name', 'isCustom', 'vehicleId', 'defaultIntervalKm', 'defaultIntervalDays']],
          ['receiptPhotos', 'id', false, ['size', 'createdAt']],
          ['inspectionChecklistStates', 'vehicleId', false, ['userId', 'updatedAt']],
          ['inspectionLogs', 'id', false, ['userId', 'vehicleId', 'date']],
          ['fuelRecords', 'id', false, ['userId', 'vehicleId', 'date', 'odometer', 'createdAt']],
          ['parts', 'id', false, ['userId', 'vehicleId', 'name', 'partNumber', 'quantity', 'updatedAt']],
          ['vehicleDocuments', 'id', false, ['userId', 'vehicleId', 'type', 'expiryDate', 'updatedAt']],
        ];

        for (const [name, keyPath, autoIncrement, indexes] of definitions) {
          const store = db.createObjectStore(name, { keyPath, autoIncrement });
          for (const index of indexes) store.createIndex(index, index, { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['vehicles', 'oilChanges', 'maintenanceRecords', 'reminderTypes', 'receiptPhotos', 'inspectionChecklistStates', 'inspectionLogs', 'fuelRecords', 'parts', 'vehicleDocuments'], 'readwrite');
        tx.objectStore('vehicles').add({
          nickname: 'Local legacy vehicle',
          userId: 'local',
          createdAt: new Date('2025-01-01T00:00:00.000Z'),
          updatedAt: new Date('2025-01-01T00:00:00.000Z'),
        });
        tx.objectStore('vehicles').add({
          id: 42,
          nickname: 'Account-owned vehicle',
          userId: 'account-a',
          createdAt: new Date('2025-02-01T00:00:00.000Z'),
          updatedAt: new Date('2025-02-01T00:00:00.000Z'),
        });
        tx.objectStore('oilChanges').add({ userId: 'account-a', vehicleId: 42, date: new Date('2025-03-01T00:00:00.000Z'), odometer: 1200, createdAt: new Date('2025-03-01T00:00:00.000Z') });
        tx.objectStore('maintenanceRecords').add({ userId: 'account-a', vehicleId: 42, reminderTypeId: 'oil-change', date: new Date('2025-03-02T00:00:00.000Z'), odometer: 1300, createdAt: new Date('2025-03-02T00:00:00.000Z') });
        tx.objectStore('reminderTypes').add({ userId: 'account-a', name: 'Custom reminder', isCustom: true });
        tx.objectStore('receiptPhotos').add({
          id: 'legacy-photo',
          size: 12,
          blob: new Blob(['legacy receipt']),
          createdAt: new Date('2025-01-01T00:00:00.000Z'),
        });
        tx.objectStore('inspectionChecklistStates').add({ userId: 'account-a', vehicleId: '42', checkedItems: { tires: true }, updatedAt: new Date('2025-03-03T00:00:00.000Z') });
        tx.objectStore('inspectionLogs').add({ userId: 'account-a', id: 'legacy-inspection', vehicleId: '42', date: new Date('2025-03-04T00:00:00.000Z'), vehicleName: 'Legacy vehicle', itemCount: 1, totalItems: 2 });
        tx.objectStore('fuelRecords').add({ userId: 'account-a', id: 'legacy-fuel', vehicleId: '42', date: new Date('2025-03-05T00:00:00.000Z'), odometer: 1400, createdAt: new Date('2025-03-05T00:00:00.000Z') });
        tx.objectStore('parts').add({ userId: 'account-a', id: 'legacy-part', vehicleId: '42', name: 'Oil filter', quantity: 1, updatedAt: new Date('2025-03-06T00:00:00.000Z') });
        tx.objectStore('vehicleDocuments').add({ userId: 'account-a', id: 'legacy-document', vehicleId: '42', type: 'insurance', expiryDate: new Date('2026-03-01T00:00:00.000Z'), updatedAt: new Date('2025-03-07T00:00:00.000Z') });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('v11 database seed transaction aborted'));
      };
    });
  });

  await page.unroute('**/*');

  const result = await page.evaluate(async () => {
    const modulePath = '/src/services/localDb.ts';
    const localDb = await import(/* @vite-ignore */ modulePath);
    const database = localDb.default;
    await database.open();

    const vehicles = await localDb.vehiclesTable.toArray();
    const receiptPhotos = await localDb.receiptPhotosTable.toArray();
    const schema = database.tables.map((table: {
      name: string;
      schema: { primKey: { name: string }; indexes: Array<{ name: string; unique: boolean }> };
    }) => ({
      name: table.name,
      primaryKey: table.schema.primKey.name,
      indexes: table.schema.indexes.map((index) => ({ name: index.name, unique: index.unique })),
    }));

    // Capture the state immediately after the v11 -> v14 upgrade, before this
    // test deliberately inserts identity and outbox fixtures for index checks.
    const migrationIdentityCount = await localDb.syncIdentityMapTable.count();
    const migrationOutboxCount = await localDb.syncOutboxTable.count();

    const isConstraintError = (error: unknown) =>
      typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      error.name === 'ConstraintError';
    let localIdentityUnique = false;
    let remoteIdentityUnique = false;
    await localDb.syncIdentityMapTable.add({
      userId: 'account-a',
      entityType: 'vehicle',
      localId: '42',
      remoteId: 'firestore-vehicle-a',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    try {
      await localDb.syncIdentityMapTable.add({
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '42',
        remoteId: 'another-remote-id',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    } catch (error) {
      localIdentityUnique = isConstraintError(error);
    }
    try {
      await localDb.syncIdentityMapTable.add({
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '99',
        remoteId: 'firestore-vehicle-a',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    } catch (error) {
      remoteIdentityUnique = isConstraintError(error);
    }

    // The same local and remote IDs may be reused by another account.
    await localDb.syncIdentityMapTable.add({
      userId: 'account-b',
      entityType: 'vehicle',
      localId: '42',
      remoteId: 'firestore-vehicle-a',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    let operationIdUnique = false;
    await localDb.syncOutboxTable.add({
      operationId: 'operation-a',
      userId: 'account-a',
      entityType: 'vehicle',
      localId: '42',
      remoteId: 'firestore-vehicle-a',
      operationType: 'update',
      payload: { nickname: 'Updated locally' },
      createdAt: new Date(),
      status: 'pending',
      attemptCount: 0,
    });
    try {
      await localDb.syncOutboxTable.add({
        operationId: 'operation-a',
        userId: 'account-b',
        entityType: 'vehicle',
        localId: '42',
        remoteId: 'firestore-vehicle-b',
        operationType: 'create',
        payload: { nickname: 'Other account' },
        createdAt: new Date(),
        status: 'pending',
        attemptCount: 0,
      });
    } catch (error) {
      operationIdUnique = isConstraintError(error);
    }

    // Entity type is part of the identity namespace, so another entity type
    // may legitimately reuse the same local and remote identifiers.
    await localDb.syncIdentityMapTable.add({
      userId: 'account-a',
      entityType: 'maintenanceRecord',
      localId: '42',
      remoteId: 'firestore-vehicle-a',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const outboxCreatedAt = new Date('2025-04-01T00:00:00.000Z');
    await localDb.syncOutboxTable.bulkAdd([
      {
        operationId: 'operation-b',
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '42',
        remoteId: 'firestore-vehicle-a',
        operationType: 'update',
        payload: { nickname: 'Second update' },
        createdAt: outboxCreatedAt,
        status: 'pending',
        attemptCount: 0,
      },
      {
        operationId: 'operation-c',
        userId: 'account-a',
        entityType: 'vehicle',
        localId: '42',
        remoteId: 'firestore-vehicle-a',
        operationType: 'delete',
        payload: null,
        createdAt: outboxCreatedAt,
        status: 'inFlight',
        attemptCount: 1,
      },
      {
        operationId: 'operation-d',
        userId: 'account-a',
        entityType: 'maintenanceRecord',
        localId: '42',
        remoteId: 'firestore-maintenance-a',
        operationType: 'create',
        payload: { notes: 'Service' },
        createdAt: outboxCreatedAt,
        status: 'pending',
        attemptCount: 0,
      },
      {
        operationId: 'operation-e',
        userId: 'account-b',
        entityType: 'vehicle',
        localId: '42',
        remoteId: 'firestore-vehicle-b',
        operationType: 'update',
        payload: { nickname: 'Account B' },
        createdAt: outboxCreatedAt,
        status: 'pending',
        attemptCount: 0,
      },
    ]);

    const outboxRows = await localDb.syncOutboxTable.toArray();
    const vehicleOperations = await localDb.syncOutboxTable
      .where('[userId+entityType+localId+sequence]')
      .between(['account-a', 'vehicle', '42', 0], ['account-a', 'vehicle', '42', Number.MAX_SAFE_INTEGER])
      .toArray();
    const accountAPendingOperations = await localDb.syncOutboxTable
      .where('[userId+status+createdAt]')
      .between(['account-a', 'pending', new Date(0)], ['account-a', 'pending', new Date(8640000000000000)])
      .toArray();

    return {
      version: database.verno,
      vehicles,
      oilChanges: await localDb.oilChangesTable.toArray(),
      maintenanceRecords: await localDb.maintenanceRecordsTable.toArray(),
      reminderTypes: await localDb.reminderTypesTable.toArray(),
      inspectionChecklistStates: await localDb.inspectionChecklistStatesTable.toArray(),
      inspectionLogs: await localDb.inspectionLogsTable.toArray(),
      fuelRecords: await localDb.fuelRecordsTable.toArray(),
      parts: await localDb.partsTable.toArray(),
      vehicleDocuments: await localDb.vehicleDocumentsTable.toArray(),
      receiptPhotos: await Promise.all(receiptPhotos.map(async (photo: { id: string; size: number; blob: Blob }) => ({
        id: photo.id,
        size: photo.size,
        blobType: photo.blob.type,
        blobSize: photo.blob.size,
        blobText: await photo.blob.text(),
      }))),
      schema,
      migrationIdentityCount,
      migrationOutboxCount,
      identityCount: await localDb.syncIdentityMapTable.count(),
      outboxCount: await localDb.syncOutboxTable.count(),
      localIdentityUnique,
      remoteIdentityUnique,
      operationIdUnique,
      outboxSequences: outboxRows.map((entry: { sequence: number }) => entry.sequence),
      vehicleOperationSequences: vehicleOperations.map((entry: { sequence: number }) => entry.sequence),
      vehicleOperationIds: vehicleOperations.map((entry: { operationId: string }) => entry.operationId),
      accountAPendingOperationIds: accountAPendingOperations.map((entry: { operationId: string }) => entry.operationId),
      accountAPendingOperationSequences: accountAPendingOperations.map((entry: { sequence: number }) => entry.sequence),
    };
  });

  expect(result.version).toBe(17);
  expect(result.vehicles).toEqual(expect.arrayContaining([
    expect.objectContaining({ nickname: 'Local legacy vehicle', userId: 'local' }),
    expect.objectContaining({ id: 42, nickname: 'Account-owned vehicle', userId: 'account-a' }),
  ]));
  expect(result.receiptPhotos).toEqual([expect.objectContaining({
    id: 'legacy-photo',
    size: 12,
    blobSize: 14,
    blobText: 'legacy receipt',
  })]);

  // Every pre-existing v11 object store must retain its seeded record and ownership.
  expect(result.oilChanges).toEqual([expect.objectContaining({ userId: 'account-a', odometer: 1200 })]);
  expect(result.maintenanceRecords).toEqual([expect.objectContaining({ userId: 'account-a', odometer: 1300 })]);
  expect(result.reminderTypes).toEqual([expect.objectContaining({ userId: 'account-a', name: 'Custom reminder' })]);
  expect(result.inspectionChecklistStates).toEqual([expect.objectContaining({ userId: 'account-a', vehicleId: '42' })]);
  expect(result.inspectionLogs).toEqual([expect.objectContaining({ userId: 'account-a', id: 'legacy-inspection' })]);
  expect(result.fuelRecords).toEqual([expect.objectContaining({ userId: 'account-a', id: 'legacy-fuel' })]);
  expect(result.parts).toEqual([expect.objectContaining({ userId: 'account-a', id: 'legacy-part' })]);
  expect(result.vehicleDocuments).toEqual([expect.objectContaining({ userId: 'account-a', id: 'legacy-document' })]);

  const identitySchema = result.schema.find((store: { name: string }) => store.name === 'syncIdentityMap');
  expect(identitySchema?.primaryKey).toBe('id');
  expect(identitySchema?.indexes).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: '[userId+entityType+localId]', unique: true }),
    expect.objectContaining({ name: '[userId+entityType+remoteId]', unique: true }),
  ]));

  const outboxSchema = result.schema.find((store: { name: string }) => store.name === 'syncOutbox');
  expect(outboxSchema?.primaryKey).toBe('sequence');
  expect(outboxSchema?.indexes).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'operationId', unique: true }),
    expect.objectContaining({ name: '[userId+status+createdAt]' }),
    expect.objectContaining({ name: '[userId+entityType+localId+sequence]' }),
    expect.objectContaining({ name: '[userId+status+leaseExpiresAt]' }),
  ]));

  expect(result.migrationIdentityCount).toBe(0);
  expect(result.migrationOutboxCount).toBe(0);
  expect(result.identityCount).toBe(3);
  expect(result.outboxCount).toBe(5);
  expect(result.localIdentityUnique).toBe(true);
  expect(result.remoteIdentityUnique).toBe(true);
  expect(result.operationIdUnique).toBe(true);

  // Auto-increment sequence keys must be strictly increasing (gaps are valid).
  expect(result.outboxSequences.length).toBe(5);
  expect(result.outboxSequences.every((sequence: number, index: number, values: number[]) =>
    index === 0 || sequence > values[index - 1],
  )).toBe(true);
  expect(result.vehicleOperationIds).toEqual(['operation-a', 'operation-b', 'operation-c']);
  expect(result.vehicleOperationSequences).toEqual([...result.vehicleOperationSequences].sort((a: number, b: number) => a - b));
  expect(result.accountAPendingOperationIds).toEqual(expect.arrayContaining(['operation-a', 'operation-b', 'operation-d']));
  expect(result.accountAPendingOperationIds).toHaveLength(3);
  expect(result.accountAPendingOperationIds).not.toContain('operation-e');
});


test('persists sync identity and outbox entries after closing and reopening IndexedDB', async ({ page }) => {
  // Keep a blank app-origin document so importing localDb does not race with
  // unrelated application startup or sign-in migration behavior.
  await page.route('**/*', async (route) => {
    if (route.request().isNavigationRequest()) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head></head><body></body></html>',
      });
      return;
    }
    await route.continue();
  });
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const modulePath = '/src/services/localDb.ts';
    const localDb = await import(/* @vite-ignore */ modulePath);
    const database = localDb.default;
    await database.open();

    const createdAt = new Date('2026-01-02T03:04:05.000Z');
    await database.transaction(
      'rw',
      localDb.syncIdentityMapTable,
      localDb.syncOutboxTable,
      async () => {
        await localDb.syncIdentityMapTable.add({
          userId: 'persistence-account',
          entityType: 'vehicle',
          localId: 'local-vehicle-7',
          remoteId: 'remote-vehicle-7',
          createdAt,
          updatedAt: createdAt,
        });
        await localDb.syncOutboxTable.add({
          operationId: 'persistence-operation-7',
          userId: 'persistence-account',
          entityType: 'vehicle',
          localId: 'local-vehicle-7',
          remoteId: 'remote-vehicle-7',
          operationType: 'update',
          payload: { nickname: 'Persisted vehicle' },
          baseRevision: 4,
          dependsOnOperationIds: ['persistence-operation-6'],
          createdAt,
          status: 'pending',
          attemptCount: 2,
          nextAttemptAt: new Date('2026-01-02T03:05:05.000Z'),
        });
      },
    );

    database.close();
    await database.open();

    const identities = await localDb.syncIdentityMapTable.toArray();
    const operations = await localDb.syncOutboxTable.toArray();
    return {
      identities,
      operations,
      version: database.verno,
    };
  });

  expect(result.version).toBe(17);
  expect(result.identities).toHaveLength(1);
  expect(result.identities[0]).toEqual(expect.objectContaining({
    userId: 'persistence-account',
    entityType: 'vehicle',
    localId: 'local-vehicle-7',
    remoteId: 'remote-vehicle-7',
    createdAt: new Date('2026-01-02T03:04:05.000Z'),
    updatedAt: new Date('2026-01-02T03:04:05.000Z'),
  }));
  expect(result.operations).toHaveLength(1);
  expect(result.operations[0]).toEqual(expect.objectContaining({
    operationId: 'persistence-operation-7',
    userId: 'persistence-account',
    entityType: 'vehicle',
    localId: 'local-vehicle-7',
    remoteId: 'remote-vehicle-7',
    operationType: 'update',
    payload: { nickname: 'Persisted vehicle' },
    baseRevision: 4,
    dependsOnOperationIds: ['persistence-operation-6'],
    createdAt: new Date('2026-01-02T03:04:05.000Z'),
    status: 'pending',
    attemptCount: 2,
    nextAttemptAt: new Date('2026-01-02T03:05:05.000Z'),
  }));
});


test('upgrades a real v12 outbox without rewriting inFlight operations and persists lease metadata', async ({ page }) => {
  await page.route('**/*', async (route) => {
    if (route.request().isNavigationRequest()) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head></head><body></body></html>',
      });
      return;
    }
    await route.continue();
  });
  await page.goto('/');

  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('OilReminderDB', 120);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const database = request.result;
        const definitions: Array<[string, string, boolean, Array<[string, string | string[], boolean?]>]> = [
          ['vehicles', 'id', true, [['userId', 'userId'], ['nickname', 'nickname'], ['model', 'model'], ['year', 'year'], ['oilChangeIntervalKm', 'oilChangeIntervalKm'], ['oilChangeIntervalDays', 'oilChangeIntervalDays'], ['createdAt', 'createdAt'], ['updatedAt', 'updatedAt']]],
          ['oilChanges', 'id', true, [['userId', 'userId'], ['vehicleId', 'vehicleId'], ['date', 'date'], ['odometer', 'odometer'], ['notes', 'notes'], ['createdAt', 'createdAt']]],
          ['maintenanceRecords', 'id', true, [['userId', 'userId'], ['vehicleId', 'vehicleId'], ['reminderTypeId', 'reminderTypeId'], ['date', 'date'], ['odometer', 'odometer'], ['cost', 'cost'], ['currency', 'currency'], ['notes', 'notes'], ['createdAt', 'createdAt']]],
          ['reminderTypes', 'id', true, [['userId', 'userId'], ['name', 'name'], ['isCustom', 'isCustom'], ['vehicleId', 'vehicleId'], ['defaultIntervalKm', 'defaultIntervalKm'], ['defaultIntervalDays', 'defaultIntervalDays']]],
          ['receiptPhotos', 'id', false, [['size', 'size'], ['createdAt', 'createdAt']]],
          ['inspectionChecklistStates', 'vehicleId', false, [['userId', 'userId'], ['updatedAt', 'updatedAt']]],
          ['inspectionLogs', 'id', false, [['userId', 'userId'], ['vehicleId', 'vehicleId'], ['date', 'date']]],
          ['fuelRecords', 'id', false, [['userId', 'userId'], ['vehicleId', 'vehicleId'], ['date', 'date'], ['odometer', 'odometer'], ['createdAt', 'createdAt']]],
          ['parts', 'id', false, [['userId', 'userId'], ['vehicleId', 'vehicleId'], ['name', 'name'], ['partNumber', 'partNumber'], ['quantity', 'quantity'], ['updatedAt', 'updatedAt']]],
          ['vehicleDocuments', 'id', false, [['userId', 'userId'], ['vehicleId', 'vehicleId'], ['type', 'type'], ['expiryDate', 'expiryDate'], ['updatedAt', 'updatedAt']]],
          ['syncIdentityMap', 'id', true, [['[userId+entityType+localId]', ['userId', 'entityType', 'localId'], true], ['[userId+entityType+remoteId]', ['userId', 'entityType', 'remoteId'], true], ['userId', 'userId'], ['entityType', 'entityType'], ['localId', 'localId'], ['remoteId', 'remoteId'], ['createdAt', 'createdAt'], ['updatedAt', 'updatedAt']]],
          ['syncOutbox', 'sequence', true, [['operationId', 'operationId', true], ['userId', 'userId'], ['entityType', 'entityType'], ['localId', 'localId'], ['remoteId', 'remoteId'], ['operationType', 'operationType'], ['status', 'status'], ['createdAt', 'createdAt'], ['nextAttemptAt', 'nextAttemptAt'], ['[userId+status+createdAt]', ['userId', 'status', 'createdAt']], ['[userId+entityType+localId+sequence]', ['userId', 'entityType', 'localId', 'sequence']]]],
        ];
        for (const [name, keyPath, autoIncrement, indexes] of definitions) {
          const store = database.createObjectStore(name, { keyPath, autoIncrement });
          for (const [indexName, indexPath, unique] of indexes) {
            store.createIndex(indexName, indexPath, { unique: unique ?? false });
          }
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction(['syncOutbox', 'syncIdentityMap'], 'readwrite');
        transaction.objectStore('syncOutbox').add({
          operationId: 'legacy-inflight-operation',
          userId: 'account-a',
          entityType: 'vehicle',
          localId: 'vehicle-1',
          remoteId: 'remote-vehicle-1',
          operationType: 'update',
          payload: { nickname: 'Keep this payload' },
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          status: 'inFlight',
          attemptCount: 2,
        });
        transaction.objectStore('syncIdentityMap').add({
          userId: 'account-a',
          entityType: 'vehicleDocument',
          localId: 'document-1',
          remoteId: 'remote-document-1',
          remoteRevision: new Date('2026-01-01T00:00:00.000Z').getTime(),
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        });
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error('v12 outbox seed transaction aborted'));
      };
    });
  });

  await page.unroute('**/*');

  const result = await page.evaluate(async () => {
    const localDb = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const database = localDb.default;
    await database.open();
    const beforeClaim = await localDb.syncOutboxTable.toArray();
    const leaseIndex =
      database.tables
        .find((table: { name: string }) => table.name === 'syncOutbox')
        ?.schema.indexes.some(
          (index: { name: string }) => index.name === '[userId+status+leaseExpiresAt]',
        ) ?? false;

    await localDb.syncOutboxTable.update(beforeClaim[0].sequence, {
      claimToken: 'claim-token-1',
      claimedAt: new Date('2026-01-01T00:01:00.000Z'),
      leaseExpiresAt: new Date('2026-01-01T00:02:00.000Z'),
    });
    database.close();
    await database.open();
    const afterReopen = await localDb.syncOutboxTable.toArray();
    const migratedVehicleDocumentIdentity = await localDb.syncIdentityMapTable
      .where('[userId+entityType+localId]')
      .equals(['account-a', 'vehicleDocument', 'document-1'])
      .first();

    return {
      version: database.verno,
      leaseIndex,
      beforeClaim: beforeClaim[0],
      afterReopen: afterReopen[0],
      migratedVehicleDocumentIdentity,
    };
  });

  expect(result.version).toBe(17);
  expect(result.leaseIndex).toBe(true);
  expect(result.beforeClaim).toEqual(expect.objectContaining({
    operationId: 'legacy-inflight-operation',
    status: 'inFlight',
    attemptCount: 2,
    payload: { nickname: 'Keep this payload' },
  }));
  expect(result.beforeClaim.claimToken).toBeUndefined();
  expect(result.beforeClaim.claimedAt).toBeUndefined();
  expect(result.beforeClaim.leaseExpiresAt).toBeUndefined();
  expect(result.afterReopen).toEqual(expect.objectContaining({
    operationId: 'legacy-inflight-operation',
    status: 'inFlight',
    claimToken: 'claim-token-1',
    claimedAt: new Date('2026-01-01T00:01:00.000Z'),
    leaseExpiresAt: new Date('2026-01-01T00:02:00.000Z'),
  }));
  expect(result.migratedVehicleDocumentIdentity).toEqual(expect.objectContaining({
    remoteRevision: 0,
  }));
});
