import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('independent devices materialize Vehicle and child Maintenance Record snapshots into separate Dexie caches', async ({
  browser,
}) => {
  const uniqueId = Date.now().toString();
  const email = `snapshot-convergence-${uniqueId}@example.com`;
  const password = 'password123';
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the snapshot convergence test account');

  const deviceA = await browser.newContext();
  const deviceB = await browser.newContext();

  try {
    const pageA = await deviceA.newPage();
    const pageB = await deviceB.newPage();
    await Promise.all([pageA.goto('/robots.txt'), pageB.goto('/robots.txt')]);
    await Promise.all([
      signInTestUser(pageA, email, password),
      signInTestUser(pageB, email, password),
    ]);
    await Promise.all([pageA.goto('/robots.txt'), pageB.goto('/robots.txt')]);

    const [uidA, uidB] = await Promise.all([
      pageA.evaluate(async () => {
        const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
        await auth.authStateReady();
        return auth.currentUser?.uid ?? null;
      }),
      pageB.evaluate(async () => {
        const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
        await auth.authStateReady();
        return auth.currentUser?.uid ?? null;
      }),
    ]);
    expect(uidA).toBe(user.localId);
    expect(uidB).toBe(user.localId);

    // Give device B a different local auto-increment sequence. A remote
    // Vehicle must be mapped to B's own Dexie key, never A's numeric key.
    await pageB.evaluate(async ({ uid }) => {
      const { vehiclesTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      await vehiclesTable.add({
        userId: 'local',
        nickname: 'Device B local-only seed',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const [{ FirestoreVehicleProvider }, { FirestoreMaintenanceRecordProvider }] =
        await Promise.all([
          import(/* @vite-ignore */ '/src/services/providers/FirestoreVehicleProvider.ts'),
          import(/* @vite-ignore */ '/src/services/providers/FirestoreMaintenanceRecordProvider.ts'),
        ]);
      const stopVehicle = new FirestoreVehicleProvider(uid).getVehicles(() => {});
      const stopMaintenance = new FirestoreMaintenanceRecordProvider(uid)
        .getMaintenanceRecords(() => {}, undefined, undefined, true);
      (window as unknown as { __snapshotStops: Array<() => void> }).__snapshotStops = [
        stopVehicle,
        stopMaintenance,
      ];
    }, { uid: user.localId });

    const source = await pageA.evaluate(async ({ uid, uniqueId }) => {
      const [
        { IndexedDBVehicleProvider },
        { processSyncOutbox },
        { syncIdentityMapTable, syncOutboxTable },
      ] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'),
        import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
        import(/* @vite-ignore */ '/src/services/localDb.ts'),
      ]);

      const vehicleProvider = new IndexedDBVehicleProvider(uid);
      const vehicleId = await vehicleProvider.addVehicle({
        nickname: `Cross-device Vehicle ${uniqueId}`,
        model: 'Test model',
        year: 2026,
        reminderIntervals: {},
      });
      const vehicleIdentity = await syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .equals([uid, 'vehicle', vehicleId])
        .first();
      if (!vehicleIdentity?.remoteId) throw new Error('Local Vehicle must have a remote identity');

      const vehicleReplay = await processSyncOutbox(uid, 10, new Date(), ['vehicle']);
      const vehicleOutbox = await syncOutboxTable
        .where('userId').equals(uid)
        .filter((entry) => entry.entityType === 'vehicle' && entry.localId === vehicleId)
        .first();

      return {
        vehicleId,
        remoteVehicleId: vehicleIdentity.remoteId,
        vehicleReplay,
        vehicleOutboxStatus: vehicleOutbox?.status,
      };
    }, { uid: user.localId, uniqueId });

    expect(source.vehicleReplay).toMatchObject({ claimed: 1, completed: 1, blocked: 0 });
    expect(source.vehicleOutboxStatus).toBe('acknowledged');

    await expect.poll(async () => pageB.evaluate(async ({ uid, nickname, remoteVehicleId }) => {
      const { vehiclesTable, syncIdentityMapTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const [vehicles, identities] = await Promise.all([
        vehiclesTable.where('userId').equals(uid).toArray(),
        syncIdentityMapTable.where('userId').equals(uid).toArray(),
      ]);
      const vehicle = vehicles.find((row) => row.nickname === nickname);
      const identity = identities.find((row) =>
        row.entityType === 'vehicle' && row.remoteId === remoteVehicleId,
      );
      return vehicle && identity
        ? { localId: vehicle.id, identityLocalId: identity.localId, revision: vehicle.syncRevision }
        : null;
    }, {
      uid: user.localId,
      nickname: `Cross-device Vehicle ${uniqueId}`,
      remoteVehicleId: source.remoteVehicleId,
    })).toEqual({
      localId: expect.any(Number),
      identityLocalId: expect.any(String),
      revision: 1,
    });

    const targetVehicle = await pageB.evaluate(async ({ uid, nickname, remoteVehicleId }) => {
      const { vehiclesTable, syncIdentityMapTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const [vehicles, identities] = await Promise.all([
        vehiclesTable.where('userId').equals(uid).toArray(),
        syncIdentityMapTable.where('userId').equals(uid).toArray(),
      ]);
      const vehicle = vehicles.find((row) => row.nickname === nickname);
      const identity = identities.find((row) =>
        row.entityType === 'vehicle' && row.remoteId === remoteVehicleId,
      );
      return { localId: vehicle?.id, mappedLocalId: identity?.localId };
    }, {
      uid: user.localId,
      nickname: `Cross-device Vehicle ${uniqueId}`,
      remoteVehicleId: source.remoteVehicleId,
    });
    expect(targetVehicle.localId).not.toBe(Number(source.vehicleId));
    expect(targetVehicle.mappedLocalId).toBe(String(targetVehicle.localId));

    const child = await pageA.evaluate(async ({ uid, vehicleId }) => {
      const [
        { IndexedDBMaintenanceRecordProvider },
        { processSyncOutbox },
        { maintenanceRecordsTable, syncIdentityMapTable, syncOutboxTable },
      ] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/providers/IndexedDBMaintenanceRecordProvider.ts'),
        import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
        import(/* @vite-ignore */ '/src/services/localDb.ts'),
      ]);
      const provider = new IndexedDBMaintenanceRecordProvider(uid);
      const date = new Date('2026-12-29T10:00:00.000Z');
      const note = `Cross-device child record ${vehicleId}`;
      await provider.addMaintenanceRecord({
        vehicleId,
        reminderTypeId: 'oil-change',
        date,
        odometer: 12000,
        cost: 125,
        notes: note,
      });
      const localRecord = await maintenanceRecordsTable
        .where('userId').equals(uid)
        .filter((row) => row.notes === note)
        .first();
      if (!localRecord || typeof localRecord.id !== 'number') {
        throw new Error('Expected the local Maintenance Record to be persisted');
      }
      const identity = await syncIdentityMapTable
        .where('[userId+entityType+localId]')
        .equals([uid, 'maintenanceRecord', String(localRecord.id)])
        .first();
      if (!identity?.remoteId) throw new Error('Maintenance Record must have a remote identity');

      const replay = await processSyncOutbox(uid, 10, new Date(), ['maintenanceRecord']);
      const outbox = await syncOutboxTable
        .where('userId').equals(uid)
        .filter((entry) => entry.entityType === 'maintenanceRecord' && entry.localId === String(localRecord.id))
        .first();
      return {
        localId: localRecord.id,
        remoteId: identity.remoteId,
        note,
        replay,
        outboxStatus: outbox?.status,
      };
    }, { uid: user.localId, vehicleId: source.vehicleId });

    expect(child.replay).toMatchObject({ claimed: 1, completed: 1, blocked: 0 });
    expect(child.outboxStatus).toBe('acknowledged');

    await expect.poll(async () => pageB.evaluate(async ({ uid, note, remoteRecordId }) => {
      const { maintenanceRecordsTable, vehiclesTable, syncIdentityMapTable } =
        await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const [records, vehicles, identities] = await Promise.all([
        maintenanceRecordsTable.where('userId').equals(uid).toArray(),
        vehiclesTable.where('userId').equals(uid).toArray(),
        syncIdentityMapTable.where('userId').equals(uid).toArray(),
      ]);
      const record = records.find((row) => row.notes === note);
      if (!record) return null;
      const vehicle = vehicles.find((row) => row.id === record.vehicleId);
      const identity = identities.find((row) =>
        row.entityType === 'maintenanceRecord' && row.remoteId === remoteRecordId,
      );
      return record && vehicle && identity
        ? {
            recordId: record.id,
            vehicleId: record.vehicleId,
            vehicleNickname: vehicle.nickname,
            mappedRecordLocalId: identity.localId,
          }
        : null;
    }, {
      uid: user.localId,
      note: child.note,
      remoteRecordId: child.remoteId,
    })).toEqual({
      recordId: expect.any(Number),
      vehicleId: targetVehicle.localId,
      vehicleNickname: `Cross-device Vehicle ${uniqueId}`,
      mappedRecordLocalId: expect.any(String),
    });

    const isolated = await pageB.evaluate(async ({ uid, remoteVehicleId, remoteRecordId }) => {
      const { syncOutboxTable, syncIdentityMapTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const [outbox, identities] = await Promise.all([
        syncOutboxTable.where('userId').equals(uid).toArray(),
        syncIdentityMapTable.where('userId').equals(uid).toArray(),
      ]);
      return {
        outboxCount: outbox.length,
        vehicleMappings: identities.filter((row) =>
          row.entityType === 'vehicle' && row.remoteId === remoteVehicleId,
        ).length,
        recordMappings: identities.filter((row) =>
          row.entityType === 'maintenanceRecord' && row.remoteId === remoteRecordId,
        ).length,
      };
    }, {
      uid: user.localId,
      remoteVehicleId: source.remoteVehicleId,
      remoteRecordId: child.remoteId,
    });
    expect(isolated).toEqual({ outboxCount: 0, vehicleMappings: 1, recordMappings: 1 });
  } finally {
    // Resolve the page from the BrowserContext here: pageB is scoped to the try
    // block, while the context remains available to finally.
    const cleanupPage = deviceB.pages()[0];
    if (cleanupPage && !cleanupPage.isClosed()) {
      await cleanupPage.evaluate(() => {
        const stops = (window as unknown as { __snapshotStops?: Array<() => void> }).__snapshotStops ?? [];
        stops.forEach((stop) => stop());
      }).catch(() => {});
    }
    await Promise.all([deviceA.close(), deviceB.close()]);
  }
});