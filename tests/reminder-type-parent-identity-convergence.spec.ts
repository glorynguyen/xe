import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('reconciles a ReminderType child after its Vehicle parent arrives from another device', async ({
  browser,
}) => {
  test.skip(test.info().project.name !== 'chromium', 'Runs once against the Firebase Emulator.');

  const uniqueId = crypto.randomUUID();
  const email = `reminder-parent-${uniqueId}@example.test`;
  const password = 'ReminderParentTest123!';
  const remoteVehicleId = `remote-parent-${uniqueId}`;
  const remoteTypeId = `remote-child-${uniqueId}`;

  const createdUser = await createTestUser(email, password);
  if (!createdUser) throw new Error('Auth Emulator must create the test account');

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    await Promise.all([pageA.goto('/'), pageB.goto('/')]);

    const [userA, userB] = await Promise.all([
      signInTestUser(pageA, email, password),
      signInTestUser(pageB, email, password),
    ]);
    expect(userB.localId).toBe(userA.localId);
    expect(userA.localId).toBe(createdUser.localId);

    // Device B creates a valid parent and child on the server. Device A
    // deliberately has no Vehicle listener yet, so its local identity is absent.
    await pageB.evaluate(async ({ uid, remoteVehicleId, remoteTypeId }) => {
      const [
        { db },
        { deliverVehicleMutation },
        { deliverReminderTypeMutation },
      ] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
        import(/* @vite-ignore */ '/src/services/reminderTypeOutboxAdapter.ts'),
      ]);
      const now = new Date();
      await deliverVehicleMutation(db, {
        operationId: `parent-create-${remoteVehicleId}`,
        userId: uid,
        entityType: 'vehicle',
        remoteId: remoteVehicleId,
        operationType: 'create',
        payload: {
          userId: uid,
          nickname: 'Parent exists remotely',
          model: 'Test model',
          year: 2026,
          revision: 1,
          lifecycle: 'active',
          createdAt: now,
          updatedAt: now,
        },
      });
      await deliverReminderTypeMutation(db, {
        operationId: `child-create-${remoteTypeId}`,
        userId: uid,
        entityType: 'reminderType',
        remoteId: remoteTypeId,
        operationType: 'create',
        createdAt: now,
        payload: {
          userId: uid,
          name: 'Child arrives before local parent identity',
          isCustom: true,
          vehicleId: remoteVehicleId,
        },
      });
    }, {
      uid: userB.localId,
      remoteVehicleId,
      remoteTypeId,
    });

    // The mounted App may already have completed its normal Vehicle mirror
    // during sign-in. Wait until that listener has observed the parent, then
    // remove only its local cache + identity so the following child snapshot
    // deterministically exercises the child-before-parent path. The existing
    // listener will not receive another parent snapshot until we subscribe
    // explicitly below.
    const initialParentIdentity = await expect.poll(async () => pageA.evaluate(async ({ uid, remoteId }) => {
      const { syncIdentityMapTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      return syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([uid, 'vehicle', remoteId])
        .first();
    }, { uid: userA.localId, remoteId: remoteVehicleId })).toEqual(expect.objectContaining({
      userId: userA.localId,
      entityType: 'vehicle',
      remoteId: remoteVehicleId,
    }));

    await pageA.evaluate(async ({ uid, remoteId }) => {
      const [
        localDb,
        { vehiclesTable, syncIdentityMapTable },
      ] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/localDb.ts').then((module) => module.default),
        import(/* @vite-ignore */ '/src/services/localDb.ts'),
      ]);
      await localDb.transaction('rw', [vehiclesTable, syncIdentityMapTable], async () => {
        const identity = await syncIdentityMapTable
          .where('[userId+entityType+remoteId]')
          .equals([uid, 'vehicle', remoteId])
          .first();
        if (!identity) throw new Error('Expected the initial Vehicle mirror identity.');
        const localId = Number(identity.localId);
        if (!Number.isSafeInteger(localId) || localId <= 0) {
          throw new Error('Vehicle identity has an invalid local ID.');
        }
        const vehicle = await vehiclesTable.get(localId);
        if (!vehicle || vehicle.userId !== uid) {
          throw new Error('Expected the initial account-owned Vehicle cache row.');
        }
        await vehiclesTable.delete(localId);
        await syncIdentityMapTable
          .where('[userId+entityType+remoteId]')
          .equals([uid, 'vehicle', remoteId])
          .delete();
      });
    }, { uid: userA.localId, remoteId: remoteVehicleId });

    // With no local parent identity, the child snapshot must retain its remote
    // Vehicle reference until a later parent snapshot supplies the mapping.
    await pageA.evaluate(async () => {
      const { FirestoreReminderTypeSnapshotProvider } = await import(
        /* @vite-ignore */ '/src/services/providers/FirestoreReminderTypeProvider.ts'
      );
      const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
      const provider = new FirestoreReminderTypeSnapshotProvider(auth.currentUser!.uid);
      provider.subscribeRemoteSnapshots();
    });

    await expect.poll(async () => pageA.evaluate(async (id) => {
      const { reminderTypesTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      return reminderTypesTable.get(id);
    }, remoteTypeId)).toEqual(expect.objectContaining({
      userId: userA.localId,
      vehicleId: remoteVehicleId,
    }));

    const identityBeforeParentSnapshot = await pageA.evaluate(async ({ uid, remoteId }) => {
      const { syncIdentityMapTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      return syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([uid, 'vehicle', remoteId])
        .first();
    }, { uid: userA.localId, remoteId: remoteVehicleId });
    expect(identityBeforeParentSnapshot).toBeUndefined();

    await pageA.evaluate(async () => {
      const { FirestoreVehicleProvider } = await import(
        /* @vite-ignore */ '/src/services/providers/FirestoreVehicleProvider.ts'
      );
      const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
      const provider = new FirestoreVehicleProvider(auth.currentUser!.uid);
      provider.getVehicles(() => {
        (window as Window & { __vehicleSnapshotReady?: boolean }).__vehicleSnapshotReady = true;
      });
    });
    await expect.poll(() => pageA.evaluate(() =>
      Boolean((window as Window & { __vehicleSnapshotReady?: boolean }).__vehicleSnapshotReady),
    )).toBe(true);

    await expect.poll(async () => pageA.evaluate(async ({ uid, remoteId }) => {
      const { syncIdentityMapTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      return syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([uid, 'vehicle', remoteId])
        .first();
    }, { uid: userA.localId, remoteId: remoteVehicleId })).toEqual(expect.objectContaining({
      userId: userA.localId,
      entityType: 'vehicle',
      remoteId: remoteVehicleId,
    }));

    const reconciledType = await pageA.evaluate(async ({ uid, remoteVehicleId, remoteTypeId }) => {
      const { reminderTypesTable, syncIdentityMapTable } = await import(
        /* @vite-ignore */ '/src/services/localDb.ts'
      );
      const identity = await syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([uid, 'vehicle', remoteVehicleId])
        .first();
      const type = await reminderTypesTable.get(remoteTypeId);
      return { localVehicleId: identity?.localId, type };
    }, { uid: userA.localId, remoteVehicleId, remoteTypeId });

    expect(reconciledType.localVehicleId).toBeDefined();
    expect(reconciledType.type).toEqual(expect.objectContaining({
      vehicleId: reconciledType.localVehicleId,
    }));
  } finally {
    await Promise.all([contextA.close(), contextB.close()]);
  }
});
