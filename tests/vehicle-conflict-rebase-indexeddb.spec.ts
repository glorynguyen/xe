import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('Vehicle conflict rebase rolls back both outbox writes on an auth-session change', async ({ page }) => {
  await page.goto('/robots.txt');

  const result = await page.evaluate(async () => {
    const localDbModule = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const conflictModule = await import(/* @vite-ignore */ '/src/services/vehicleConflictResolution.ts');
    const authSessionModule = await import(/* @vite-ignore */ '/src/services/authSession.ts');
    const database = localDbModule.default;
    const outbox = localDbModule.syncOutboxTable;
    await database.open();
    await outbox.clear();

    const original = {
      operationId: 'vehicle-rebase-indexeddb-rollback',
      userId: 'vehicle-rebase-indexeddb-account',
      entityType: 'vehicle' as const,
      localId: '51',
      remoteId: 'remote-vehicle-51',
      operationType: 'update' as const,
      payload: { nickname: 'Original blocked intent' },
      baseRevision: 7,
      dependsOnOperationIds: [],
      createdAt: new Date('2026-12-31T01:00:00.000Z'),
      status: 'blocked' as const,
      attemptCount: 2,
      blockedReason: 'Vehicle revision conflict: expected 7, found 8.',
    };
    const sequence = await outbox.add(original);
    const generation = authSessionModule.getAuthSessionGeneration();
    const originalUpdate = outbox.update.bind(outbox);
    let oldRowWasWritten = false;

    outbox.update = async (...args: Parameters<typeof outbox.update>) => {
      const updated = await originalUpdate(...args);
      oldRowWasWritten = true;
      authSessionModule.advanceAuthSessionGeneration();
      return updated;
    };

    let failure = '';
    try {
      await conflictModule.rebaseBlockedVehicleOperation({
        userId: original.userId,
        operationId: original.operationId,
        newOperationId: 'vehicle-rebase-indexeddb-new',
        newPayload: { nickname: 'Confirmed new intent' },
        newBaseRevision: 8,
        expectedSessionGeneration: generation,
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.update = originalUpdate;
    }

    database.close();
    await database.open();
    const persistedOld = await outbox.get(sequence);
    const persistedRows = await outbox.toArray();
    database.close();
    return { failure, oldRowWasWritten, persistedOld, persistedRows, original };
  });

  expect(result.oldRowWasWritten).toBe(true);
  expect(result.failure).toContain('fenced by an auth session change');
  expect(result.persistedRows).toHaveLength(1);
  expect(result.persistedOld).toMatchObject({
    operationId: result.original.operationId,
    payload: result.original.payload,
    baseRevision: 7,
    status: 'blocked',
  });
  expect(result.persistedOld?.supersededByOperationId).toBeUndefined();
});

test('Vehicle conflict rebase commits both immutable operations in real IndexedDB', async ({ page }) => {
  await page.goto('/robots.txt');

  const result = await page.evaluate(async () => {
    const localDbModule = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const conflictModule = await import(/* @vite-ignore */ '/src/services/vehicleConflictResolution.ts');
    const authSessionModule = await import(/* @vite-ignore */ '/src/services/authSession.ts');
    const database = localDbModule.default;
    const outbox = localDbModule.syncOutboxTable;
    await database.open();
    await outbox.clear();

    const original = {
      operationId: 'vehicle-rebase-indexeddb-commit',
      userId: 'vehicle-rebase-indexeddb-account',
      entityType: 'vehicle' as const,
      localId: '52',
      remoteId: 'remote-vehicle-52',
      operationType: 'update' as const,
      payload: { nickname: 'Original blocked intent', nested: { immutable: true } },
      baseRevision: 11,
      dependsOnOperationIds: [],
      createdAt: new Date('2026-12-31T01:00:00.000Z'),
      status: 'blocked' as const,
      attemptCount: 3,
      blockedReason: 'Vehicle revision conflict: expected 11, found 12.',
    };
    const sequence = await outbox.add(original);
    const result = await conflictModule.rebaseBlockedVehicleOperation({
      userId: original.userId,
      operationId: original.operationId,
      newOperationId: 'vehicle-rebase-indexeddb-new-commit',
      newPayload: { nickname: 'Confirmed against revision 12' },
      newBaseRevision: 12,
      expectedSessionGeneration: authSessionModule.getAuthSessionGeneration(),
    });

    database.close();
    await database.open();
    const persistedOld = await outbox.get(sequence);
    const persistedRows = await outbox.toArray();
    database.close();
    return { result, persistedOld, persistedRows, original };
  });

  expect(result.result.status).toBe('rebased');
  expect(result.persistedRows).toHaveLength(2);
  expect(result.persistedOld).toMatchObject({
    operationId: result.original.operationId,
    payload: result.original.payload,
    baseRevision: result.original.baseRevision,
    attemptCount: result.original.attemptCount,
    blockedReason: result.original.blockedReason,
    status: 'superseded',
    supersededByOperationId: 'vehicle-rebase-indexeddb-new-commit',
  });
  expect(result.persistedRows).toEqual(expect.arrayContaining([
    expect.objectContaining({
      operationId: 'vehicle-rebase-indexeddb-new-commit',
      payload: { nickname: 'Confirmed against revision 12' },
      baseRevision: 12,
      status: 'pending',
      attemptCount: 0,
    }),
  ]));
});


test('Authoritative Vehicle Rebase rolls back outbox, Vehicle, and identity writes in real IndexedDB', async ({ page }) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-rebase-rollback-${uniqueId}@example.com`;
  const password = 'password123';
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  await signInTestUser(page, email, password);
  await page.goto('/robots.txt');

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { auth },
      { default: database, vehiclesTable, syncIdentityMapTable, syncOutboxTable },
      authSession,
      { commitConfirmedVehicleConflictRebase },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/authSession.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleConflictRebase.ts'),
    ]);
    await database.open();
    await auth.authStateReady();
    if (auth.currentUser?.uid !== uid) throw new Error('Expected authenticated account before Rebase rollback.');

    const now = new Date('2026-12-31T03:00:00.000Z');
    const remoteId = `vehicle-rebase-rollback-${uniqueId}`;
    const localId = await vehiclesTable.add({
      userId: uid,
      nickname: 'Local stale value',
      model: 'Toyota Camry',
      year: 2024,
      syncRevision: 4,
      lifecycle: 'active',
      createdAt: now,
      updatedAt: now,
    });
    const identityId = await syncIdentityMapTable.add({
      userId: uid,
      entityType: 'vehicle',
      localId: String(localId),
      remoteId,
      remoteRevision: 4,
      remoteDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    const operationId = `vehicle-rebase-old-${uniqueId}`;
    const sequence = await syncOutboxTable.add({
      operationId,
      userId: uid,
      entityType: 'vehicle',
      localId: String(localId),
      remoteId,
      operationType: 'update',
      payload: { userId: uid, nickname: 'Original immutable intent' },
      baseRevision: 4,
      dependsOnOperationIds: [],
      createdAt: now,
      status: 'blocked',
      attemptCount: 2,
      blockedReason: 'Vehicle revision conflict: expected 4, found 5.',
    });

    const generation = authSession.getAuthSessionGeneration();
    const originalVehicleUpdate = vehiclesTable.update.bind(vehiclesTable);
    const originalIdentityUpdate = syncIdentityMapTable.update.bind(syncIdentityMapTable);
    let vehicleWriteExecuted = false;
    vehiclesTable.update = async (...args: Parameters<typeof vehiclesTable.update>) => {
      const updated = await originalVehicleUpdate(...args);
      vehicleWriteExecuted = true;
      return updated;
    };
    syncIdentityMapTable.update = async (...args: Parameters<typeof syncIdentityMapTable.update>) => {
      const updated = await originalIdentityUpdate(...args);
      authSession.advanceAuthSessionGeneration();
      return updated;
    };

    let failure = '';
    try {
      await commitConfirmedVehicleConflictRebase({
        userId: uid,
        operationId,
        newOperationId: `vehicle-rebase-new-${uniqueId}`,
        newPayload: { userId: uid, nickname: 'Confirmed replacement intent' },
        reviewedRevision: 5,
        expectedBlockedBaseRevision: 4,
        expectedSessionGeneration: generation,
        now,
      }, {
        id: remoteId,
        data: {
          userId: uid,
          nickname: 'Authoritative cloud value',
          model: 'Toyota Camry',
          year: 2024,
          revision: 5,
          lifecycle: 'active',
          createdAt: now,
          updatedAt: now,
        },
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      vehiclesTable.update = originalVehicleUpdate;
      syncIdentityMapTable.update = originalIdentityUpdate;
    }

    database.close();
    await database.open();
    const [vehicle, oldOperation, newOperation, identity] = await Promise.all([
      vehiclesTable.get(localId),
      syncOutboxTable.get(sequence),
      syncOutboxTable.where('operationId').equals(`vehicle-rebase-new-${uniqueId}`).first(),
      syncIdentityMapTable.get(identityId),
    ]);
    database.close();
    return { failure, vehicleWriteExecuted, vehicle, oldOperation, newOperation, identity };
  }, { uid: user.localId, uniqueId });

  expect(result.vehicleWriteExecuted).toBe(true);
  expect(result.failure).toContain('fenced by an auth session change');
  expect(result.vehicle).toMatchObject({ nickname: 'Local stale value', syncRevision: 4 });
  expect(result.oldOperation).toMatchObject({
    operationId: `vehicle-rebase-old-${uniqueId}`,
    status: 'blocked',
    baseRevision: 4,
    payload: { nickname: 'Original immutable intent' },
  });
  expect(result.newOperation).toBeUndefined();
  expect(result.identity).toMatchObject({ remoteRevision: 4, remoteDeleted: false });
});

test('Authoritative Vehicle Rebase commits the replacement and optimistic Vehicle state in real IndexedDB', async ({ page }) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-rebase-commit-${uniqueId}@example.com`;
  const password = 'password123';
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  await signInTestUser(page, email, password);
  await page.goto('/robots.txt');

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { auth },
      { default: database, vehiclesTable, syncIdentityMapTable, syncOutboxTable },
      authSession,
      { commitConfirmedVehicleConflictRebase },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/authSession.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleConflictRebase.ts'),
    ]);
    await database.open();
    await auth.authStateReady();
    if (auth.currentUser?.uid !== uid) throw new Error('Expected authenticated account before Rebase commit.');

    const now = new Date('2026-12-31T03:00:00.000Z');
    const remoteId = `vehicle-rebase-commit-${uniqueId}`;
    const localId = await vehiclesTable.add({
      userId: uid,
      nickname: 'Local stale value',
      model: 'Toyota Camry',
      year: 2024,
      syncRevision: 4,
      lifecycle: 'active',
      createdAt: now,
      updatedAt: now,
    });
    const identityId = await syncIdentityMapTable.add({
      userId: uid,
      entityType: 'vehicle',
      localId: String(localId),
      remoteId,
      remoteRevision: 4,
      remoteDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    const operationId = `vehicle-rebase-old-commit-${uniqueId}`;
    const sequence = await syncOutboxTable.add({
      operationId,
      userId: uid,
      entityType: 'vehicle',
      localId: String(localId),
      remoteId,
      operationType: 'update',
      payload: { userId: uid, nickname: 'Original immutable intent' },
      baseRevision: 4,
      dependsOnOperationIds: [],
      createdAt: now,
      status: 'blocked',
      attemptCount: 2,
      blockedReason: 'Vehicle revision conflict: expected 4, found 5.',
    });

    const committed = await commitConfirmedVehicleConflictRebase({
      userId: uid,
      operationId,
      newOperationId: `vehicle-rebase-new-commit-${uniqueId}`,
      newPayload: { userId: uid, nickname: 'Confirmed replacement intent' },
      reviewedRevision: 5,
      expectedBlockedBaseRevision: 4,
      expectedSessionGeneration: authSession.getAuthSessionGeneration(),
      now,
    }, {
      id: remoteId,
      data: {
        userId: uid,
        nickname: 'Authoritative cloud value',
        model: 'Toyota Camry',
        year: 2024,
        revision: 5,
        lifecycle: 'active',
        createdAt: now,
        updatedAt: now,
      },
    });

    database.close();
    await database.open();
    const [vehicle, oldOperation, newOperation, identity] = await Promise.all([
      vehiclesTable.get(localId),
      syncOutboxTable.get(sequence),
      syncOutboxTable.where('operationId').equals(`vehicle-rebase-new-commit-${uniqueId}`).first(),
      syncIdentityMapTable.get(identityId),
    ]);
    database.close();
    return { committed, vehicle, oldOperation, newOperation, identity };
  }, { uid: user.localId, uniqueId });

  expect(result.committed.status).toBe('rebased');
  expect(result.vehicle).toMatchObject({
    nickname: 'Confirmed replacement intent',
    model: 'Toyota Camry',
    syncRevision: 5,
  });
  expect(result.oldOperation).toMatchObject({
    operationId: `vehicle-rebase-old-commit-${uniqueId}`,
    status: 'superseded',
    resolution: 'rebase',
    supersededByOperationId: `vehicle-rebase-new-commit-${uniqueId}`,
    baseRevision: 4,
    payload: { nickname: 'Original immutable intent' },
  });
  expect(result.newOperation).toMatchObject({
    operationId: `vehicle-rebase-new-commit-${uniqueId}`,
    status: 'pending',
    baseRevision: 5,
    payload: { nickname: 'Confirmed replacement intent' },
    attemptCount: 0,
  });
  expect(result.identity).toMatchObject({ remoteRevision: 5, remoteDeleted: false });
});
