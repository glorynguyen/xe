import { expect, test } from '@playwright/test';

test('Vehicle conflict supersede rolls back on an auth-session change inside a real IndexedDB transaction', async ({ page }) => {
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
      operationId: 'vehicle-conflict-indexeddb-rollback',
      userId: 'vehicle-conflict-indexeddb-account',
      entityType: 'vehicle' as const,
      localId: '41',
      remoteId: 'remote-vehicle-41',
      operationType: 'update' as const,
      payload: { nickname: 'Device B intent', nested: { immutable: true } },
      baseRevision: 7,
      dependsOnOperationIds: [],
      createdAt: new Date('2026-12-30T11:00:00.000Z'),
      status: 'blocked' as const,
      attemptCount: 2,
      blockedReason: 'Vehicle revision conflict: expected 7, found 8.',
    };
    const sequence = await outbox.add(original);
    const generation = authSessionModule.getAuthSessionGeneration();
    const originalUpdate = outbox.update.bind(outbox);
    let updateWasWritten = false;

    outbox.update = async (...args: Parameters<typeof outbox.update>) => {
      const updated = await originalUpdate(...args);
      updateWasWritten = true;
      // Simulate sign-out/sign-in after the IndexedDB write but before the
      // transaction callback can commit.
      authSessionModule.advanceAuthSessionGeneration();
      return updated;
    };

    let failure = '';
    try {
      await conflictModule.supersedeBlockedVehicleOperation({
        userId: original.userId,
        operationId: original.operationId,
        expectedSessionGeneration: generation,
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      outbox.update = originalUpdate;
    }

    database.close();
    await database.open();
    const persisted = await outbox.get(sequence);
    const persistedCount = await outbox.count();
    database.close();

    return {
      failure,
      updateWasWritten,
      persisted,
      persistedCount,
      original,
    };
  });

  expect(result.updateWasWritten).toBe(true);
  expect(result.failure).toContain('fenced by an auth session change');
  expect(result.persistedCount).toBe(1);
  expect(result.persisted).toEqual(expect.objectContaining({
    operationId: result.original.operationId,
    userId: result.original.userId,
    entityType: 'vehicle',
    payload: result.original.payload,
    baseRevision: result.original.baseRevision,
    dependsOnOperationIds: [],
    attemptCount: 2,
    blockedReason: result.original.blockedReason,
    status: 'blocked',
  }));
  expect(result.persisted?.claimToken).toBeUndefined();
  expect(result.persisted?.leaseExpiresAt).toBeUndefined();
});

test('Vehicle conflict supersede commits on real IndexedDB and preserves immutable intent', async ({ page }) => {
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
      operationId: 'vehicle-conflict-indexeddb-commit',
      userId: 'vehicle-conflict-indexeddb-account',
      entityType: 'vehicle' as const,
      localId: '42',
      remoteId: 'remote-vehicle-42',
      operationType: 'update' as const,
      payload: { nickname: 'Confirmed intent', nested: { immutable: true } },
      baseRevision: 11,
      dependsOnOperationIds: ['prior-acknowledged-operation'],
      createdAt: new Date('2026-12-30T11:00:00.000Z'),
      status: 'blocked' as const,
      attemptCount: 3,
      blockedReason: 'Vehicle revision conflict: expected 11, found 12.',
    };
    const sequence = await outbox.add(original);
    const result = await conflictModule.supersedeBlockedVehicleOperation({
      userId: original.userId,
      operationId: original.operationId,
      expectedSessionGeneration: authSessionModule.getAuthSessionGeneration(),
    });

    database.close();
    await database.open();
    const persisted = await outbox.get(sequence);
    database.close();
    return { result, persisted, original };
  });

  expect(result.result.status).toBe('superseded');
  expect(result.persisted).toEqual(expect.objectContaining({
    operationId: result.original.operationId,
    userId: result.original.userId,
    entityType: 'vehicle',
    localId: result.original.localId,
    remoteId: result.original.remoteId,
    operationType: 'update',
    payload: result.original.payload,
    baseRevision: result.original.baseRevision,
    dependsOnOperationIds: result.original.dependsOnOperationIds,
    attemptCount: result.original.attemptCount,
    blockedReason: result.original.blockedReason,
    status: 'superseded',
  }));
});
