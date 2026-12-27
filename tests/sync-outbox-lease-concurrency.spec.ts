import { expect, test } from '@playwright/test';

test('serializes concurrent account claims in real IndexedDB', async ({ page }) => {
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
    const lease = await import(/* @vite-ignore */ '/src/services/outboxLease.ts');
    const database = localDb.default;
    await database.delete();
    await database.open();

    const createdAt = new Date();
    const base = {
      userId: 'concurrent-account',
      entityType: 'vehicle' as const,
      localId: 'vehicle-1',
      remoteId: 'remote-vehicle-1',
      operationType: 'update' as const,
      payload: { nickname: 'Concurrent test' },
      baseRevision: 1,
      createdAt,
      status: 'pending' as const,
      attemptCount: 0,
    };
    const firstSequence = await localDb.syncOutboxTable.add({
      ...base,
      operationId: 'concurrent-op-1',
    });
    const secondSequence = await localDb.syncOutboxTable.add({
      ...base,
      operationId: 'concurrent-op-2',
      localId: 'vehicle-2',
      remoteId: 'remote-vehicle-2',
    });

    // Both calls begin together against the same real IndexedDB database.
    const claims = await Promise.all([
      lease.claimOutboxOperation({
        userId: 'concurrent-account',
        sequence: firstSequence,
        claimToken: 'concurrent-token-1',
        leaseDurationMs: 60_000,
      }),
      lease.claimOutboxOperation({
        userId: 'concurrent-account',
        sequence: secondSequence,
        claimToken: 'concurrent-token-2',
        leaseDurationMs: 60_000,
      }),
    ]);
    const rows = await localDb.syncOutboxTable.where('userId')
      .equals('concurrent-account').toArray();
    const inFlight = rows.filter((row: { status: string }) => row.status === 'inFlight');

    // The winning claim is then allowed to expire and be reclaimed. The old
    // fencing token must not be able to finish the new owner's operation.
    const winner = claims.find((claim: { sequence: number } | null) => claim !== null);
    if (!winner) throw new Error('Expected exactly one concurrent claim to win');
    const expiredAt = new Date(winner.leaseExpiresAt.getTime() + 1);
    const reclaimed = await lease.claimOutboxOperation({
      userId: 'concurrent-account',
      sequence: winner.sequence,
      claimToken: 'reclaimed-token',
      now: expiredAt,
      leaseDurationMs: 60_000,
    });
    const staleFinish = await lease.finishOutboxClaim({
      userId: 'concurrent-account',
      sequence: winner.sequence,
      claimToken: winner.claimToken,
      now: new Date(expiredAt.getTime() + 1),
      status: 'acknowledged',
    });
    const afterReclaim = await localDb.syncOutboxTable.get(winner.sequence);

    await database.delete();
    return {
      claimCount: claims.filter(Boolean).length,
      nullClaimCount: claims.filter((claim: unknown) => claim === null).length,
      inFlightCount: inFlight.length,
      reclaimedToken: reclaimed?.claimToken,
      staleFinish,
      persistedToken: afterReclaim?.claimToken,
    };
  });

  expect(result).toEqual({
    claimCount: 1,
    nullClaimCount: 1,
    inFlightCount: 1,
    reclaimedToken: 'reclaimed-token',
    staleFinish: false,
    persistedToken: 'reclaimed-token',
  });
});
