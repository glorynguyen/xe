import { expect, test } from '@playwright/test';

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
