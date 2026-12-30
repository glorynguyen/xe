import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('the production Vehicle outbox worker blocks a stale device intent without losing its immutable payload', async ({
  browser,
}) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-outbox-conflict-${uniqueId}@example.com`;
  const password = 'password123';
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');

  const deviceA = await browser.newContext();
  const deviceB = await browser.newContext();

  try {
    const pageA = await deviceA.newPage();
    const pageB = await deviceB.newPage();
    await Promise.all([
      signInTestUser(pageA, email, password),
      signInTestUser(pageB, email, password),
    ]);
    await Promise.all([pageA.goto('/robots.txt'), pageB.goto('/robots.txt')]);

    // Wait until Firebase has restored the injected auth session in each isolated browser context.
    const authenticatedUids = await Promise.all([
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
    expect(authenticatedUids).toEqual([user.localId, user.localId]);

    const remoteId = `vehicle-outbox-conflict-${uniqueId}`;
    const baseline = await pageA.evaluate(async ({ uid, remoteId, uniqueId }) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      return deliverVehicleMutation(db, {
        operationId: `vehicle-create-${uniqueId}`,
        userId: uid,
        entityType: 'vehicle',
        remoteId,
        operationType: 'create',
        payload: {
          userId: uid,
          nickname: `Baseline ${uniqueId}`,
          revision: 1,
          lifecycle: 'active',
          createdAt: new Date('2026-12-30T10:00:00.000Z'),
          updatedAt: new Date('2026-12-30T10:00:00.000Z'),
        },
      });
    }, { uid: user.localId, remoteId, uniqueId });
    expect(baseline).toMatchObject({ status: 'acknowledged', revision: 1 });

    const seedAndMutate = async (page: typeof pageA, nickname: string) =>
      page.evaluate(async ({ uid, remoteId, nickname }) => {
        const [{ default: database, vehiclesTable, syncIdentityMapTable }, { IndexedDBVehicleProvider }] =
          await Promise.all([
            import(/* @vite-ignore */ '/src/services/localDb.ts'),
            import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'),
          ]);
        await database.open();
        const now = new Date('2026-12-30T10:00:00.000Z');
        const localId = await vehiclesTable.add({
          userId: uid,
          nickname: `Baseline ${remoteId}`,
          syncRevision: 1,
          lifecycle: 'active',
          createdAt: now,
          updatedAt: now,
        });
        await syncIdentityMapTable.add({
          userId: uid,
          entityType: 'vehicle',
          localId: String(localId),
          remoteId,
          remoteRevision: 1,
          createdAt: now,
          updatedAt: now,
        });
        await new IndexedDBVehicleProvider(uid).updateVehicle(String(localId), { nickname });
        const operations = await database.table('syncOutbox').toArray();
        const operation = operations.find((entry: { entityType: string; localId: string }) =>
          entry.entityType === 'vehicle' && entry.localId === String(localId),
        );
        if (!operation) throw new Error('Expected local Vehicle update to create an outbox operation.');
        return { localId, operation };
      }, { uid: user.localId, remoteId, nickname });

    const [localA, localB] = await Promise.all([
      seedAndMutate(pageA, `Device A winner ${uniqueId}`),
      seedAndMutate(pageB, `Device B stale intent ${uniqueId}`),
    ]);
    expect(localA.operation).toMatchObject({
      entityType: 'vehicle', operationType: 'update', status: 'pending', baseRevision: 1,
      payload: expect.objectContaining({ nickname: `Device A winner ${uniqueId}` }),
    });
    expect(localB.operation).toMatchObject({
      entityType: 'vehicle', operationType: 'update', status: 'pending', baseRevision: 1,
      payload: expect.objectContaining({ nickname: `Device B stale intent ${uniqueId}` }),
    });
    expect(localA.operation.dependsOnOperationIds ?? []).toEqual([]);
    expect(localB.operation.dependsOnOperationIds ?? []).toEqual([]);

    const replayA = await pageA.evaluate(async (uid) => {
      const { processVehicleSyncOutbox } = await import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts');
      return processVehicleSyncOutbox(uid);
    }, user.localId);
    expect(replayA).toMatchObject({ claimed: 1, completed: 1, blocked: 0, retried: 0 });

    const replayB = await pageB.evaluate(async (uid) => {
      const { processVehicleSyncOutbox } = await import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts');
      return processVehicleSyncOutbox(uid);
    }, user.localId);
    expect(replayB).toMatchObject({ claimed: 1, completed: 0, blocked: 1, retried: 0, ambiguous: 0 });

    const blockedState = await pageB.evaluate(async ({ uid, localId }) => {
      const { syncOutboxTable, vehiclesTable } =
        await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const operation = await syncOutboxTable
        .where('userId').equals(uid)
        .filter((entry) => entry.entityType === 'vehicle' && entry.localId === String(localId))
        .first();
      const vehicle = await vehiclesTable.get(Number(localId));
      if (!operation || !vehicle) throw new Error('Expected blocked outbox operation and local Vehicle to remain persisted.');
      return { operation, vehicle };
    }, { uid: user.localId, localId: localB.localId });

    expect(blockedState.operation).toMatchObject({
      operationId: localB.operation.operationId,
      status: 'blocked',
      attemptCount: 1,
      baseRevision: 1,
      payload: localB.operation.payload,
    });
    expect(blockedState.operation.blockedReason).toContain('Vehicle revision conflict');
    expect(blockedState.operation.claimToken).toBeUndefined();
    expect(blockedState.operation.leaseExpiresAt).toBeUndefined();
    expect(blockedState.vehicle.nickname).toBe(`Device B stale intent ${uniqueId}`);

    // A blocked conflict is durable user-action work, not an automatic retry candidate.
    const secondReplayB = await pageB.evaluate(async (uid) => {
      const { processVehicleSyncOutbox } = await import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts');
      return processVehicleSyncOutbox(uid);
    }, user.localId);
    expect(secondReplayB).toMatchObject({ considered: 0, claimed: 0, completed: 0, blocked: 0, retried: 0 });

    const afterSecondReplay = await pageB.evaluate(async ({ uid, localId }) => {
      const { syncOutboxTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const operation = await syncOutboxTable
        .where('userId').equals(uid)
        .filter((entry) => entry.entityType === 'vehicle' && entry.localId === String(localId))
        .first();
      if (!operation) throw new Error('Blocked Vehicle operation disappeared after the second worker pass.');
      return operation;
    }, { uid: user.localId, localId: localB.localId });
    expect(afterSecondReplay).toMatchObject({
      operationId: localB.operation.operationId,
      status: 'blocked',
      attemptCount: 1,
      baseRevision: 1,
      payload: localB.operation.payload,
    });

    const remote = await pageA.evaluate(async (remoteId) => {
      const [{ db }, { doc, getDoc }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
      ]);
      const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
      const data = snapshot.data();
      return { revision: data?.revision, nickname: data?.nickname, lastMutationOperationId: data?.lastMutationOperationId };
    }, remoteId);
    expect(remote).toEqual({
      revision: 2,
      nickname: `Device A winner ${uniqueId}`,
      lastMutationOperationId: localA.operation.operationId,
    });
  } finally {
    await Promise.all([deviceA.close(), deviceB.close()]);
  }
});
