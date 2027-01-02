import { expect, test } from '@playwright/test';

test('rolls back the complete local Vehicle cascade when receipt-photo cleanup fails', async ({
  page,
}) => {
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

    // Signed-in deletes require a persisted identity before the cascade begins.
    // Keep this mapping so the test reaches receipt-photo cleanup and verifies
    // rollback without weakening the production fail-closed identity guard.
    await localDb.syncIdentityMapTable.add({
      userId,
      entityType: 'vehicle',
      localId: String(vehicleId),
      remoteId: 'remote-rollback-vehicle',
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
      identityMappings: await localDb.syncIdentityMapTable.toArray(),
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
  expect(result.identityMappings).toEqual([
    expect.objectContaining({
      userId: 'vehicle-delete-rollback-account',
      entityType: 'vehicle',
      localId: String(result.vehicleId),
      remoteId: 'remote-rollback-vehicle',
    }),
  ]);
  expect(result.receiptPhotoExists).toBe(true);
  expect(result.receiptBlobText).toBe('receipt bytes');
});

test('preserves receipt blobs required by unfinished upload jobs during Vehicle cascade', async ({
  page,
}) => {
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
    const localDb = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const { IndexedDBVehicleProvider } = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'
    );
    const database = localDb.default;
    await database.open();

    const userId = 'vehicle-delete-photo-jobs-account';
    const now = new Date('2026-12-25T12:00:00.000Z');
    const vehicleId = await localDb.vehiclesTable.add({
      userId,
      nickname: 'Photo lifecycle vehicle',
      createdAt: now,
      updatedAt: now,
    });
    const otherVehicleId = await localDb.vehiclesTable.add({
      userId,
      nickname: 'Other vehicle',
      createdAt: now,
      updatedAt: now,
    });

    await localDb.maintenanceRecordsTable.add({
      userId,
      vehicleId,
      reminderTypeId: 'oil-change',
      date: now,
      odometer: 1000,
      receiptPhotos: [
        { id: 'pending-upload-photo', size: 10 },
        { id: 'inflight-upload-photo', size: 11 },
        { id: 'shared-photo', size: 12 },
        { id: 'completed-upload-photo', size: 13 },
      ],
      createdAt: now,
    });
    await localDb.maintenanceRecordsTable.add({
      userId,
      vehicleId: otherVehicleId,
      reminderTypeId: 'oil-change',
      date: now,
      odometer: 2000,
      receiptPhotos: [{ id: 'shared-photo', size: 12 }],
      createdAt: now,
    });

    for (const [id, size] of [
      ['pending-upload-photo', 10],
      ['inflight-upload-photo', 11],
      ['shared-photo', 12],
      ['completed-upload-photo', 13],
    ] as Array<[string, number]>) {
      await localDb.receiptPhotosTable.add({
        id,
        blob: new Blob([id], { type: 'text/plain' }),
        size,
        createdAt: now,
      });
    }

    await localDb.receiptPhotoJobsTable.bulkAdd([
      {
        jobId: 'pending-upload-job',
        userId,
        photoId: 'pending-upload-photo',
        action: 'upload',
        status: 'pending',
        attemptCount: 0,
        createdAt: now,
        nextAttemptAt: now,
      },
      {
        jobId: 'inflight-upload-job',
        userId,
        photoId: 'inflight-upload-photo',
        action: 'upload',
        status: 'inFlight',
        attemptCount: 2,
        createdAt: now,
        claimToken: 'active-photo-lease',
        leaseExpiresAt: new Date(now.getTime() + 60_000),
      },
      {
        jobId: 'shared-upload-job',
        userId,
        photoId: 'shared-photo',
        action: 'upload',
        status: 'completed',
        attemptCount: 1,
        createdAt: now,
        completedAt: now,
      },
      {
        jobId: 'completed-upload-job',
        userId,
        photoId: 'completed-upload-photo',
        action: 'upload',
        status: 'completed',
        attemptCount: 1,
        createdAt: now,
        completedAt: now,
      },
    ]);

    await new IndexedDBVehicleProvider(userId).deleteVehicle(String(vehicleId));

    const photoIds = [
      'pending-upload-photo',
      'inflight-upload-photo',
      'shared-photo',
      'completed-upload-photo',
    ];
    const photos = {
      'pending-upload-photo': Boolean(await localDb.receiptPhotosTable.get('pending-upload-photo')),
      'inflight-upload-photo': Boolean(await localDb.receiptPhotosTable.get('inflight-upload-photo')),
      'shared-photo': Boolean(await localDb.receiptPhotosTable.get('shared-photo')),
      'completed-upload-photo': Boolean(await localDb.receiptPhotosTable.get('completed-upload-photo')),
    };
    const jobs = await localDb.receiptPhotoJobsTable.where('userId').equals(userId).toArray();
    const inFlightJob = jobs.find((job) => job.jobId === 'inflight-upload-job');

    const remainingMaintenanceRecords = await localDb.maintenanceRecordsTable.toArray();
    database.close();
    return {
      photos,
      jobs,
      inFlightJob,
      remainingMaintenanceRecords,
    };
  });

  expect(result.photos).toEqual({
    'pending-upload-photo': true,
    'inflight-upload-photo': true,
    'shared-photo': true,
    'completed-upload-photo': false,
  });
  expect(result.jobs).toHaveLength(4);
  expect(result.inFlightJob).toEqual(
    expect.objectContaining({
      status: 'inFlight',
      attemptCount: 2,
      claimToken: 'active-photo-lease',
    }),
  );
  expect(result.remainingMaintenanceRecords).toHaveLength(1);
  expect(result.remainingMaintenanceRecords[0].receiptPhotos).toEqual([
    { id: 'shared-photo', size: 12 },
  ]);
});

test('atomically records a Vehicle delete after earlier Vehicle operations', async ({ page }) => {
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
    const localDb = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const { IndexedDBVehicleProvider } = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'
    );
    const database = localDb.default;
    await database.open();

    const userId = 'vehicle-delete-outbox-account';
    const now = new Date('2026-12-25T12:00:00.000Z');
    const vehicleId = await localDb.vehiclesTable.add({
      userId,
      nickname: 'Delete vehicle',
      createdAt: now,
      updatedAt: now,
    });
    const remoteId = 'remote-delete-vehicle';
    await localDb.syncIdentityMapTable.add({
      userId,
      entityType: 'vehicle',
      localId: String(vehicleId),
      remoteId,
      createdAt: now,
      updatedAt: now,
    });
    await localDb.syncOutboxTable.add({
      operationId: 'pending-vehicle-create',
      userId,
      entityType: 'vehicle',
      localId: String(vehicleId),
      remoteId,
      operationType: 'create',
      payload: { nickname: 'Delete vehicle' },
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });
    await localDb.maintenanceRecordsTable.add({
      userId,
      vehicleId,
      reminderTypeId: 'oil-change',
      date: now,
      odometer: 1000,
      receiptPhotos: [{ id: 'delete-photo', size: 13 }],
      createdAt: now,
    });
    await localDb.receiptPhotosTable.add({
      id: 'delete-photo',
      blob: new Blob(['delete receipt'], { type: 'text/plain' }),
      size: 13,
      createdAt: now,
    });

    const outbox = localDb.syncOutboxTable;
    const originalAdd = outbox.add.bind(outbox);
    outbox.add = async (entry: unknown) => {
      await originalAdd(entry);
      throw new Error('injected delete outbox failure');
    };
    let failure = '';
    try {
      await new IndexedDBVehicleProvider(userId).deleteVehicle(String(vehicleId));
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.add = originalAdd;
    }

    database.close();
    await database.open();
    const afterFailure = {
      vehicle: await localDb.vehiclesTable.get(vehicleId),
      maintenanceCount: await localDb.maintenanceRecordsTable.count(),
      receiptPhotoExists: Boolean(await localDb.receiptPhotosTable.get('delete-photo')),
      operations: await outbox.toArray(),
      identityCount: await localDb.syncIdentityMapTable.count(),
    };

    const provider = new IndexedDBVehicleProvider(userId);
    const unmappedVehicleId = await localDb.vehiclesTable.add({
      userId,
      nickname: 'Unmapped vehicle',
      createdAt: now,
      updatedAt: now,
    });
    let localOnlyDeleteError = '';
    try {
      await provider.deleteVehicle(String(unmappedVehicleId));
    } catch (error) {
      localOnlyDeleteError = error instanceof Error ? error.message : String(error);
    }
    const localOnlyVehicleRemoved = !(await localDb.vehiclesTable.get(unmappedVehicleId));

    await provider.deleteVehicle(String(vehicleId));
    const finalState = {
      vehicle: await localDb.vehiclesTable.get(vehicleId),
      maintenanceCount: await localDb.maintenanceRecordsTable.count(),
      receiptPhotoExists: Boolean(await localDb.receiptPhotosTable.get('delete-photo')),
      identityCount: await localDb.syncIdentityMapTable.count(),
      operations: await outbox.toArray(),
    };

    database.close();
    return {
      failure,
      localOnlyDeleteError,
      localOnlyVehicleRemoved,
      vehicleId,
      remoteId,
      afterFailure,
      finalState,
    };
  });

  expect(result.failure).toContain('injected delete outbox failure');
  expect(result.localOnlyDeleteError).toBe('');
  expect(result.localOnlyVehicleRemoved).toBe(true);
  expect(result.afterFailure.vehicle).toEqual(
    expect.objectContaining({
      id: result.vehicleId,
      nickname: 'Delete vehicle',
    }),
  );
  expect(result.afterFailure.maintenanceCount).toBe(1);
  expect(result.afterFailure.receiptPhotoExists).toBe(true);
  expect(result.afterFailure.identityCount).toBe(1);
  expect(result.afterFailure.operations).toHaveLength(1);

  expect(result.finalState.vehicle).toBeUndefined();
  expect(result.finalState.maintenanceCount).toBe(0);
  expect(result.finalState.receiptPhotoExists).toBe(false);
  expect(result.finalState.identityCount).toBe(1);
  expect(result.finalState.operations).toHaveLength(2);
  expect(result.finalState.operations[1]).toEqual(
    expect.objectContaining({
      userId: 'vehicle-delete-outbox-account',
      entityType: 'vehicle',
      localId: String(result.vehicleId),
      remoteId: result.remoteId,
      operationType: 'delete',
      status: 'pending',
      payload: null,
      dependsOnOperationIds: ['pending-vehicle-create'],
    }),
  );
});
