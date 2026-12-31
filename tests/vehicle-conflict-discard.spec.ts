import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('Discard fetches the authoritative Vehicle and atomically reconciles a blocked device intent', async ({
  browser,
}) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-conflict-discard-${uniqueId}@example.com`;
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

    const uids = await Promise.all([pageA, pageB].map((page) => page.evaluate(async () => {
      const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
      await auth.authStateReady();
      return auth.currentUser?.uid ?? null;
    })));
    expect(uids).toEqual([user.localId, user.localId]);

    const remoteId = `vehicle-conflict-discard-${uniqueId}`;
    await pageA.evaluate(async ({ uid, remoteId, uniqueId }) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      await deliverVehicleMutation(db, {
        operationId: `discard-baseline-${uniqueId}`,
        userId: uid,
        entityType: 'vehicle',
        remoteId,
        operationType: 'create',
        payload: {
          userId: uid,
          nickname: `Baseline ${uniqueId}`,
          model: 'Toyota Camry',
          year: 2024,
          revision: 1,
          lifecycle: 'active',
          createdAt: new Date('2026-12-30T10:00:00.000Z'),
          updatedAt: new Date('2026-12-30T10:00:00.000Z'),
        },
      });
    }, { uid: user.localId, remoteId, uniqueId });

    const seedAndUpdate = async (page: typeof pageA, nickname: string) =>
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
          model: 'Toyota Camry',
          year: 2024,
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
        const operation = await database.table('syncOutbox').where('userId').equals(uid)
          .filter((entry: { entityType: string; localId: string }) =>
            entry.entityType === 'vehicle' && entry.localId === String(localId),
          ).first();
        if (!operation) throw new Error('Expected a durable Vehicle update intent.');
        return { localId, operation };
      }, { uid: user.localId, remoteId, nickname });

    const [winner, stale] = await Promise.all([
      seedAndUpdate(pageA, `Device A winner ${uniqueId}`),
      seedAndUpdate(pageB, `Device B stale intent ${uniqueId}`),
    ]);

    const replayA = await pageA.evaluate(async (uid) => {
      const { processVehicleSyncOutbox } = await import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts');
      return processVehicleSyncOutbox(uid);
    }, user.localId);
    expect(replayA).toMatchObject({ claimed: 1, completed: 1, blocked: 0 });

    const replayB = await pageB.evaluate(async (uid) => {
      const { processVehicleSyncOutbox } = await import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts');
      return processVehicleSyncOutbox(uid);
    }, user.localId);
    expect(replayB).toMatchObject({ claimed: 1, completed: 0, blocked: 1 });

    const discard = await pageB.evaluate(async ({ uid, operationId }) => {
      const [{ discardBlockedVehicleOperation }, { getAuthSessionGeneration }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/vehicleConflictDiscard.ts'),
        import(/* @vite-ignore */ '/src/services/authSession.ts'),
      ]);
      return discardBlockedVehicleOperation({
        userId: uid,
        operationId,
        expectedSessionGeneration: getAuthSessionGeneration(),
      });
    }, { uid: user.localId, operationId: stale.operation.operationId });

    expect(discard).toMatchObject({
      status: 'discarded',
      remoteId,
      remoteRevision: 2,
      materialization: { updated: 1, skippedStale: 0, skippedPending: 0 },
    });

    const localState = await pageB.evaluate(async ({ uid, localId, operationId }) => {
      const { vehiclesTable, syncOutboxTable, syncIdentityMapTable } =
        await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const [vehicle, operation, identity] = await Promise.all([
        vehiclesTable.get(localId),
        syncOutboxTable.where('operationId').equals(operationId).first(),
        syncIdentityMapTable.where('[userId+entityType+localId]').equals([uid, 'vehicle', String(localId)]).first(),
      ]);
      return { vehicle, operation, identity };
    }, { uid: user.localId, localId: stale.localId, operationId: stale.operation.operationId });

    expect(localState.vehicle).toMatchObject({
      nickname: `Device A winner ${uniqueId}`,
      syncRevision: 2,
    });
    expect(localState.operation).toMatchObject({
      operationId: stale.operation.operationId,
      payload: stale.operation.payload,
      baseRevision: 1,
      status: 'superseded',
      resolution: 'discard',
    });
    expect(localState.identity).toMatchObject({ remoteId, remoteRevision: 2 });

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
      lastMutationOperationId: winner.operation.operationId,
    });
  } finally {
    await Promise.all([deviceA.close(), deviceB.close()]);
  }
});


test('Discard rolls back its outbox and Vehicle writes when the auth session changes inside IndexedDB', async ({
  page,
}) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-conflict-discard-rollback-${uniqueId}@example.com`;
  const password = 'password123';
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  await signInTestUser(page, email, password);
  await page.goto('/robots.txt');

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { auth, db: firestore },
      { default: database, vehiclesTable, syncIdentityMapTable, syncOutboxTable },
      authSession,
      { deliverVehicleMutation },
      { discardBlockedVehicleOperation },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/authSession.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleConflictDiscard.ts'),
    ]);
    await database.open();
    await auth.authStateReady();
    if (auth.currentUser?.uid !== uid) throw new Error('Expected the authenticated test user before Discard rollback.');
    const remoteId = `discard-rollback-${uniqueId}`;
    await deliverVehicleMutation(firestore, {
      operationId: `discard-rollback-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Remote baseline',
        model: 'Toyota Camry',
        year: 2024,
        revision: 1,
        lifecycle: 'active',
        createdAt: new Date('2026-12-30T10:00:00.000Z'),
        updatedAt: new Date('2026-12-30T10:00:00.000Z'),
      },
    });

    const now = new Date('2026-12-31T02:00:00.000Z');
    const localId = await vehiclesTable.add({
      userId: uid,
      nickname: 'Local blocked value',
      model: 'Toyota Camry',
      year: 2024,
      syncRevision: 1,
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
    const operationId = `discard-rollback-operation-${uniqueId}`;
    const sequence = await syncOutboxTable.add({
      operationId,
      userId: uid,
      entityType: 'vehicle',
      localId: String(localId),
      remoteId,
      operationType: 'update',
      payload: { nickname: 'Local blocked value' },
      baseRevision: 1,
      dependsOnOperationIds: [],
      createdAt: now,
      status: 'blocked',
      attemptCount: 1,
      blockedReason: 'Vehicle revision conflict: expected 1, found 2.',
    });

    const generation = authSession.getAuthSessionGeneration();
    const originalUpdate = vehiclesTable.update.bind(vehiclesTable);
    let vehicleRowWasWritten = false;
    vehiclesTable.update = async (...args: Parameters<typeof vehiclesTable.update>) => {
      const updated = await originalUpdate(...args);
      vehicleRowWasWritten = true;
      authSession.advanceAuthSessionGeneration();
      return updated;
    };

    let failure = '';
    try {
      await discardBlockedVehicleOperation({
        userId: uid,
        operationId,
        expectedSessionGeneration: generation,
        now,
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      vehiclesTable.update = originalUpdate;
    }

    database.close();
    await database.open();
    const [vehicle, operation, identity] = await Promise.all([
      vehiclesTable.get(localId),
      syncOutboxTable.get(sequence),
      syncIdentityMapTable.where('[userId+entityType+localId]')
        .equals([uid, 'vehicle', String(localId)]).first(),
    ]);
    database.close();
    return { failure, vehicleRowWasWritten, vehicle, operation, identity, localId };
  }, { uid: user.localId, uniqueId });

  expect(result.vehicleRowWasWritten).toBe(true);
  expect(result.failure).toContain('fenced by an auth session change');
  expect(result.vehicle).toMatchObject({ nickname: 'Local blocked value', syncRevision: 1 });
  expect(result.operation).toMatchObject({
    operationId: `discard-rollback-operation-${uniqueId}`,
    status: 'blocked',
    baseRevision: 1,
  });
  expect(result.operation?.resolution).toBeUndefined();
  expect(result.identity).toMatchObject({ remoteRevision: 1 });
});
