import { expect, test } from '@playwright/test';

test('rolls back the complete local Vehicle cascade when receipt-photo cleanup fails', async ({ page }) => {
  // Use a blank app-origin document so importing the real Dexie modules does not
  // race with React startup, auth state, or the sign-in migration flow.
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
    const localDbModulePath = '/src/services/localDb.ts';
    const providerModulePath = '/src/services/providers/IndexedDBVehicleProvider.ts';
    const localDb = await import(/* @vite-ignore */ localDbModulePath);
    const { IndexedDBVehicleProvider } = await import(/* @vite-ignore */ providerModulePath);
    const database = localDb.default;
    await database.open();

    const userId = 'vehicle-delete-rollback-account';
    const now = new Date('2026-12-25T12:00:00.000Z');
    const vehicleId = await localDb.vehiclesTable.add({
      userId,
      nickname: 'Rollback vehicle',
      createdAt: now,
      updatedAt: now,
    });

    await localDb.oilChangesTable.add({
      userId,
      vehicleId,
      date: now,
      odometer: 1000,
      createdAt: now,
    });
    await localDb.maintenanceRecordsTable.add({
      userId,
      vehicleId,
      reminderTypeId: 'oil-change',
      date: now,
      odometer: 1000,
      receiptPhotos: [{ id: 'rollback-photo', size: 14 }],
      createdAt: now,
    });
    await localDb.reminderTypesTable.add({
      userId,
      name: 'Vehicle-specific reminder',
      isCustom: true,
      vehicleId,
    });
    await localDb.inspectionChecklistStatesTable.put({
      userId,
      vehicleId: String(vehicleId),
      checkedItems: { brakes: true },
      updatedAt: now,
    });
    await localDb.inspectionLogsTable.put({
      id: 'rollback-inspection',
      userId,
      vehicleId: String(vehicleId),
      vehicleName: 'Rollback vehicle',
      date: now,
      itemCount: 1,
      totalItems: 1,
    });
    await localDb.vehicleDocumentsTable.add({
      id: 'rollback-document',
      userId,
      vehicleId: String(vehicleId),
      type: 'insurance',
      title: 'Insurance',
      expiryDate: now,
      receiptPhotos: [{ id: 'rollback-photo', size: 14 }],
      createdAt: now,
      updatedAt: now,
    });
    await localDb.fuelRecordsTable.add({
      id: 'rollback-fuel',
      userId,
      vehicleId: String(vehicleId),
      date: now,
      odometer: 1000,
      liters: 10,
      fullTank: true,
      createdAt: now,
    });
    await localDb.partsTable.add({
      id: 'rollback-part',
      userId,
      vehicleId: String(vehicleId),
      name: 'Oil filter',
      quantity: 1,
      createdAt: now,
      updatedAt: now,
    });
    await localDb.receiptPhotosTable.add({
      id: 'rollback-photo',
      blob: new Blob(['receipt bytes'], { type: 'text/plain' }),
      size: 14,
      createdAt: now,
    });

    // Inject a failure after the photo row has actually been deleted. If the
    // provider's Dexie transaction is real and spans the cascade, the rejection
    // must restore that photo and every earlier/later row in the transaction.
    const photoTable = localDb.receiptPhotosTable;
    const originalDelete = photoTable.delete.bind(photoTable);
    photoTable.delete = async (key: string) => {
      await originalDelete(key);
      throw new Error('injected receipt-photo cleanup failure');
    };

    let errorMessage = '';
    try {
      await new IndexedDBVehicleProvider(userId).deleteVehicle(String(vehicleId));
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      photoTable.delete = originalDelete;
    }

    database.close();
    await database.open();

    const [
      vehicles,
      oilChanges,
      maintenanceRecords,
      reminderTypes,
      inspectionStates,
      inspectionLogs,
      vehicleDocuments,
      fuelRecords,
      parts,
      receiptPhoto,
    ] = await Promise.all([
      localDb.vehiclesTable.toArray(),
      localDb.oilChangesTable.toArray(),
      localDb.maintenanceRecordsTable.toArray(),
      localDb.reminderTypesTable.toArray(),
      localDb.inspectionChecklistStatesTable.toArray(),
      localDb.inspectionLogsTable.toArray(),
      localDb.vehicleDocumentsTable.toArray(),
      localDb.fuelRecordsTable.toArray(),
      localDb.partsTable.toArray(),
      localDb.receiptPhotosTable.get('rollback-photo'),
    ]);

    return {
      errorMessage,
      vehicleId,
      vehicles,
      oilChanges,
      maintenanceRecords,
      reminderTypes,
      inspectionStates,
      inspectionLogs,
      vehicleDocuments,
      fuelRecords,
      parts,
      receiptPhotoExists: Boolean(receiptPhoto),
      receiptBlobText: receiptPhoto ? await receiptPhoto.blob.text() : null,
    };
  });

  expect(result.errorMessage).toContain('injected receipt-photo cleanup failure');
  expect(result.vehicles).toEqual([
    expect.objectContaining({ id: result.vehicleId, userId: 'vehicle-delete-rollback-account' }),
  ]);
  expect(result.oilChanges).toHaveLength(1);
  expect(result.maintenanceRecords).toHaveLength(1);
  expect(result.reminderTypes).toHaveLength(1);
  expect(result.inspectionStates).toHaveLength(1);
  expect(result.inspectionLogs).toHaveLength(1);
  expect(result.vehicleDocuments).toHaveLength(1);
  expect(result.fuelRecords).toHaveLength(1);
  expect(result.parts).toHaveLength(1);
  expect(result.receiptPhotoExists).toBe(true);
  expect(result.receiptBlobText).toBe('receipt bytes');
});
