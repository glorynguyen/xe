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

  expect(result.version).toBe(11);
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
