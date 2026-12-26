import { expect, test } from '@playwright/test';

test('claims outbox operations atomically across tabs and only recovers expired leases', async ({ page, context }) => {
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

  const secondPage = await context.newPage();
  await secondPage.route('**/*', async (route) => {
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
  await secondPage.goto('/');

  const fixtures = await page.evaluate(async () => {
    const localDb = await import('/src/services/localDb.ts');
    await localDb.default.open();
    await localDb.syncOutboxTable.clear();

    const now = new Date('2026-12-26T12:00:00.000Z');
    const pendingSequence = await localDb.syncOutboxTable.add({
      operationId: 'atomic-claim-pending',
      userId: 'account-a',
      entityType: 'vehicle',
      localId: 'vehicle-1',
      remoteId: 'remote-1',
      operationType: 'create',
      payload: { nickname: 'Test' },
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });
    const liveLeaseSequence = await localDb.syncOutboxTable.add({
      operationId: 'atomic-claim-live',
      userId: 'account-b',
      entityType: 'vehicle',
      localId: 'vehicle-2',
      remoteId: 'remote-2',
      operationType: 'update',
      payload: {},
      createdAt: now,
      status: 'inFlight',
      attemptCount: 1,
      claimToken: 'live-owner',
      claimedAt: new Date(now.getTime() - 1000),
      leaseExpiresAt: new Date(now.getTime() + 60_000),
    });
    const expiredLeaseSequence = await localDb.syncOutboxTable.add({
      operationId: 'atomic-claim-expired',
      userId: 'account-c',
      entityType: 'vehicle',
      localId: 'vehicle-3',
      remoteId: 'remote-3',
      operationType: 'update',
      payload: {},
      createdAt: now,
      status: 'inFlight',
      attemptCount: 1,
      claimToken: 'expired-owner',
      claimedAt: new Date(now.getTime() - 60_000),
      leaseExpiresAt: new Date(now.getTime() - 1),
    });
    const legacySequence = await localDb.syncOutboxTable.add({
      operationId: 'atomic-claim-legacy',
      userId: 'account-d',
      entityType: 'vehicle',
      localId: 'vehicle-4',
      remoteId: 'remote-4',
      operationType: 'update',
      payload: {},
      createdAt: now,
      status: 'inFlight',
      attemptCount: 1,
    });
    return { pendingSequence, liveLeaseSequence, expiredLeaseSequence, legacySequence };
  });

  const claimFromPage = async (targetPage: typeof page, sequence: number, token: string, userId = 'account-a') =>
    targetPage.evaluate(async ({ sequence, token, userId }) => {
      const { claimOutboxOperation } = await import('/src/services/outboxLease.ts');
      return claimOutboxOperation({
        userId,
        sequence,
        claimToken: token,
        now: new Date('2026-12-26T12:00:00.000Z'),
        leaseDurationMs: 30_000,
      });
    }, { sequence, token, userId });

  const [claimA, claimB] = await Promise.all([
    claimFromPage(page, fixtures.pendingSequence, 'tab-a'),
    claimFromPage(secondPage, fixtures.pendingSequence, 'tab-b'),
  ]);
  expect([claimA, claimB].filter(Boolean)).toHaveLength(1);

  expect(await claimFromPage(secondPage, fixtures.liveLeaseSequence, 'new-owner', 'account-b')).toBeNull();
  const expiredClaim = await claimFromPage(page, fixtures.expiredLeaseSequence, 'recovered-owner', 'account-c');
  expect(expiredClaim).toMatchObject({ claimToken: 'recovered-owner', userId: 'account-a' });
  const staleFinish = await page.evaluate(async (sequence) => {
    const { finishOutboxClaim } = await import('/src/services/outboxLease.ts');
    return finishOutboxClaim({
      userId: 'account-c', sequence, claimToken: 'expired-owner', status: 'acknowledged',
      updates: { acknowledgedAt: new Date('2026-12-26T12:00:01.000Z') },
    });
  }, fixtures.expiredLeaseSequence);
  expect(staleFinish).toBe(false);
  const currentFinish = await page.evaluate(async (sequence) => {
    const { finishOutboxClaim } = await import('/src/services/outboxLease.ts');
    return finishOutboxClaim({
      userId: 'account-c', sequence, claimToken: 'recovered-owner', status: 'acknowledged',
      updates: { acknowledgedAt: new Date('2026-12-26T12:00:02.000Z') },
    });
  }, fixtures.expiredLeaseSequence);
  expect(currentFinish).toBe(true);

  expect(await claimFromPage(page, fixtures.legacySequence, 'legacy-recovery', 'account-d')).toBeNull();
  expect(await claimFromPage(page, fixtures.pendingSequence, 'wrong-account', 'account-b')).toBeNull();

  const finalRows = await page.evaluate(async () => {
    const localDb = await import('/src/services/localDb.ts');
    return localDb.syncOutboxTable.toArray();
  });
  const pendingRow = finalRows.find((row) => row.operationId === 'atomic-claim-pending');
  expect(pendingRow?.status).toBe('inFlight');
  expect(['tab-a', 'tab-b']).toContain(pendingRow?.claimToken);
  expect(finalRows.find((row) => row.operationId === 'atomic-claim-live')?.claimToken).toBe('live-owner');
  expect(finalRows.find((row) => row.operationId === 'atomic-claim-expired')?.status).toBe('acknowledged');
  expect(finalRows.find((row) => row.operationId === 'atomic-claim-expired')?.claimToken).toBeUndefined();
  expect(finalRows.find((row) => row.operationId === 'atomic-claim-legacy')?.status).toBe('inFlight');
});
