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
  expect(expiredClaim).toMatchObject({ claimToken: 'recovered-owner', userId: 'account-c' });
  const staleFinish = await page.evaluate(async (sequence) => {
    const { finishOutboxClaim } = await import('/src/services/outboxLease.ts');
    return finishOutboxClaim({
      userId: 'account-c', sequence, claimToken: 'expired-owner', now: new Date('2026-12-26T12:00:02.000Z'), status: 'acknowledged',
      updates: { acknowledgedAt: new Date('2026-12-26T12:00:01.000Z') },
    });
  }, fixtures.expiredLeaseSequence);
  expect(staleFinish).toBe(false);
  const currentFinish = await page.evaluate(async (sequence) => {
    const { finishOutboxClaim } = await import('/src/services/outboxLease.ts');
    return finishOutboxClaim({
      userId: 'account-c', sequence, claimToken: 'recovered-owner', now: new Date('2026-12-26T12:00:02.000Z'), status: 'acknowledged',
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



test('Vehicle-only claim requeues an expired foreign lease without bypassing dependencies', async ({ page }) => {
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
    const localDb = await import('/src/services/localDb.ts');
    const { claimOutboxOperation } = await import('/src/services/outboxLease.ts');
    await localDb.default.open();
    await localDb.syncOutboxTable.clear();

    const now = new Date('2026-12-26T12:00:00.000Z');
    const expiredMaintenanceSequence = await localDb.syncOutboxTable.add({
      operationId: 'expired-maintenance-owner',
      userId: 'account-a',
      entityType: 'maintenanceRecord',
      localId: 'record-1',
      remoteId: 'remote-record-1',
      operationType: 'create',
      payload: {},
      createdAt: now,
      status: 'inFlight',
      attemptCount: 1,
      claimToken: 'expired-maintenance-claim',
      claimedAt: new Date(now.getTime() - 60_000),
      leaseExpiresAt: new Date(now.getTime() - 1),
    });
    const dependentVehicleSequence = await localDb.syncOutboxTable.add({
      operationId: 'vehicle-waits-for-maintenance',
      userId: 'account-a',
      entityType: 'vehicle',
      localId: 'vehicle-dependent',
      remoteId: 'remote-dependent',
      operationType: 'update',
      payload: {},
      dependsOnOperationIds: ['expired-maintenance-owner'],
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });
    const independentVehicleSequence = await localDb.syncOutboxTable.add({
      operationId: 'vehicle-independent-progress',
      userId: 'account-a',
      entityType: 'vehicle',
      localId: 'vehicle-independent',
      remoteId: 'remote-independent',
      operationType: 'create',
      payload: {},
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });

    const claimOptions = {
      userId: 'account-a',
      claimToken: 'vehicle-worker-claim',
      now,
      leaseDurationMs: 30_000,
      allowedEntityTypes: ['vehicle'] as const,
    };
    const dependentClaim = await claimOutboxOperation({
      ...claimOptions,
      sequence: dependentVehicleSequence,
    });
    const independentClaim = await claimOutboxOperation({
      ...claimOptions,
      sequence: independentVehicleSequence,
      claimToken: 'vehicle-independent-claim',
    });
    const rows = await localDb.syncOutboxTable.toArray();
    return {
      dependentClaim,
      independentClaim,
      maintenance: rows.find((row) => row.sequence === expiredMaintenanceSequence),
      dependentVehicle: rows.find((row) => row.sequence === dependentVehicleSequence),
      independentVehicle: rows.find((row) => row.sequence === independentVehicleSequence),
    };
  });

  expect(result.dependentClaim).toBeNull();
  expect(result.independentClaim).toMatchObject({
    operationId: 'vehicle-independent-progress',
    claimToken: 'vehicle-independent-claim',
  });
  expect(result.maintenance?.status).toBe('pending');
  expect(result.maintenance).not.toHaveProperty('claimToken');
  expect(result.maintenance).not.toHaveProperty('claimedAt');
  expect(result.maintenance).not.toHaveProperty('leaseExpiresAt');
  expect(result.dependentVehicle?.status).toBe('pending');
  expect(result.independentVehicle?.status).toBe('inFlight');
});

test('enforces dependency ordering and one in-flight delivery per account', async ({ page }) => {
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

  const sequences = await page.evaluate(async () => {
    const localDb = await import('/src/services/localDb.ts');
    await localDb.default.open();
    await localDb.syncOutboxTable.clear();
    const now = new Date('2026-12-26T12:00:00.000Z');
    const parent = await localDb.syncOutboxTable.add({
      operationId: 'dependency-parent',
      userId: 'account-a',
      entityType: 'vehicle',
      localId: 'vehicle-1',
      remoteId: 'remote-vehicle-1',
      operationType: 'create',
      payload: {},
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });
    const child = await localDb.syncOutboxTable.add({
      operationId: 'dependency-child',
      userId: 'account-a',
      entityType: 'maintenanceRecord',
      localId: 'record-1',
      remoteId: 'remote-record-1',
      operationType: 'create',
      payload: {},
      dependsOnOperationIds: ['dependency-parent'],
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });
    const laterSameEntity = await localDb.syncOutboxTable.add({
      operationId: 'same-entity-later',
      userId: 'account-a',
      entityType: 'vehicle',
      localId: 'vehicle-1',
      remoteId: 'remote-vehicle-1',
      operationType: 'update',
      payload: {},
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });
    const otherAccount = await localDb.syncOutboxTable.add({
      operationId: 'other-account-independent',
      userId: 'account-b',
      entityType: 'vehicle',
      localId: 'vehicle-2',
      remoteId: 'remote-vehicle-2',
      operationType: 'create',
      payload: {},
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });
    return { parent, child, laterSameEntity, otherAccount };
  });

  const claim = (sequence: number, userId: string, token: string) =>
    page.evaluate(async ({ sequence, userId, token }) => {
      const { claimOutboxOperation } = await import('/src/services/outboxLease.ts');
      return claimOutboxOperation({
        userId,
        sequence,
        claimToken: token,
        now: new Date('2026-12-26T12:00:00.000Z'),
        leaseDurationMs: 30_000,
      });
    }, { sequence, userId, token });

  expect(await claim(sequences.child, 'account-a', 'child-too-early')).toBeNull();
  expect(await claim(sequences.laterSameEntity, 'account-a', 'update-too-early')).toBeNull();

  const parentClaim = await claim(sequences.parent, 'account-a', 'parent-owner');
  expect(parentClaim?.operationId).toBe('dependency-parent');

  // Account B may progress independently while account A holds its lease.
  const otherAccountClaim = await claim(sequences.otherAccount, 'account-b', 'account-b-owner');
  expect(otherAccountClaim?.operationId).toBe('other-account-independent');

  const finish = await page.evaluate(async ({ sequence, userId, token }) => {
    const { finishOutboxClaim } = await import('/src/services/outboxLease.ts');
    return finishOutboxClaim({
      userId,
      sequence,
      claimToken: token,
      now: new Date('2026-12-26T12:00:01.000Z'),
      status: 'acknowledged',
      updates: { acknowledgedAt: new Date('2026-12-26T12:00:01.000Z') },
    });
  }, { sequence: sequences.parent, userId: 'account-a', token: 'parent-owner' });
  expect(finish).toBe(true);

  const childClaim = await claim(sequences.child, 'account-a', 'child-owner');
  expect(childClaim?.operationId).toBe('dependency-child');
  expect(await claim(sequences.laterSameEntity, 'account-a', 'update-still-waits')).toBeNull();
});


test('renews only a live lease owned by the matching account and fencing token', async ({ page }) => {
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

  const sequence = await page.evaluate(async () => {
    const localDb = await import('/src/services/localDb.ts');
    await localDb.default.open();
    await localDb.syncOutboxTable.clear();
    return localDb.syncOutboxTable.add({
      operationId: 'lease-renewal-operation',
      userId: 'account-a',
      entityType: 'vehicle',
      localId: 'vehicle-renewal',
      remoteId: 'remote-renewal',
      operationType: 'create',
      payload: {},
      createdAt: new Date('2026-12-26T12:00:00.000Z'),
      status: 'pending',
      attemptCount: 0,
    });
  });

  const claim = await page.evaluate(async (sequence) => {
    const { claimOutboxOperation } = await import('/src/services/outboxLease.ts');
    return claimOutboxOperation({
      userId: 'account-a',
      sequence,
      claimToken: 'renewal-owner',
      now: new Date('2026-12-26T12:00:00.000Z'),
      leaseDurationMs: 30_000,
    });
  }, sequence);
  expect(claim?.claimToken).toBe('renewal-owner');

  const renew = (userId: string, token: string, at: string, durationMs = 30_000) =>
    page.evaluate(async ({ sequence, userId, token, at, durationMs }) => {
      const { renewOutboxClaim } = await import('/src/services/outboxLease.ts');
      return renewOutboxClaim({
        userId,
        sequence,
        claimToken: token,
        now: new Date(at),
        leaseDurationMs: durationMs,
      });
    }, { sequence, userId, token, at, durationMs });

  expect(await renew('account-b', 'renewal-owner', '2026-12-26T12:00:10.000Z')).toBe(false);
  expect(await renew('account-a', 'stale-owner', '2026-12-26T12:00:10.000Z')).toBe(false);
  expect(await renew('account-a', 'renewal-owner', '2026-12-26T12:00:10.000Z')).toBe(true);

  const renewedExpiry = await page.evaluate(async (sequence) => {
    const localDb = await import('/src/services/localDb.ts');
    const entry = await localDb.syncOutboxTable.get(sequence);
    return entry?.leaseExpiresAt?.toISOString();
  }, sequence);
  expect(renewedExpiry).toBe('2026-12-26T12:00:40.000Z');

  // A short renewal from a delayed callback must not shorten the existing lease.
  expect(await renew('account-a', 'renewal-owner', '2026-12-26T12:00:11.000Z', 1_000)).toBe(true);
  const nonShortenedExpiry = await page.evaluate(async (sequence) => {
    const localDb = await import('/src/services/localDb.ts');
    const entry = await localDb.syncOutboxTable.get(sequence);
    return entry?.leaseExpiresAt?.toISOString();
  }, sequence);
  expect(nonShortenedExpiry).toBe('2026-12-26T12:00:40.000Z');

  // At the exact expiry boundary, renewal must fail rather than resurrect ownership.
  expect(await renew('account-a', 'renewal-owner', '2026-12-26T12:00:40.000Z')).toBe(false);
  expect(await renew('account-a', 'renewal-owner', '2026-12-26T12:00:39.999Z')).toBe(true);

  const lateFinish = await page.evaluate(async (sequence) => {
    const { finishOutboxClaim } = await import('/src/services/outboxLease.ts');
    return finishOutboxClaim({
      userId: 'account-a',
      sequence,
      claimToken: 'renewal-owner',
      now: new Date('2026-12-26T12:01:09.999Z'),
      status: 'acknowledged',
    });
  }, sequence);
  expect(lateFinish).toBe(false);
});
