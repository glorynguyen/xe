import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

// Playwright cannot reliably route requests owned by a service worker. Keep
// this transport-boundary test on the page network path so the injected reset
// reaches the actual Firebase SDK request.
test.use({ serviceWorkers: 'block' });

type PreparedAccount = {
  uid: string;
  uniqueId: string;
};

async function prepareAuthenticatedAccount(
  page: import('@playwright/test').Page,
  scenario: string,
): Promise<PreparedAccount> {
  const uniqueId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `${scenario}-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the SDK response-loss test account');
  await signInTestUser(page, email, password);
  await page.goto('/robots.txt');

  const authenticatedUid = await page.evaluate(async () => {
    const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
    await auth.authStateReady();
    return auth.currentUser?.uid ?? null;
  });
  expect(authenticatedUid).toBe(user.localId);

  return { uid: user.localId, uniqueId };
}

function isFirestoreCommit(body: string): boolean {
  let decodedBody = body;
  try {
    decodedBody = decodeURIComponent(body.replace(/\\+/g, ' '));
  } catch {
    // Keep the original body when it is not URL-encoded.
  }
  return /"writes"\\s*:|writes%22%3A/i.test(decodedBody);
}

function decodeCommitBody(body: string): string {
  try {
    return decodeURIComponent(body.replace(/\\+/g, ' '));
  } catch {
    return body;
  }
}

test('Firestore SDK retries a committed write after its first response is lost', async ({ page }) => {
  const { uid, uniqueId } = await prepareAuthenticatedAccount(page, 'sdk-self-recovery');

  let droppedCommittedResponses = 0;
  const committedResponseStatuses: number[] = [];
  const commitBodies: string[] = [];
  const observedEmulatorPosts: string[] = [];

  await page.context().route('**/*', async (route) => {
    const request = route.request();
    const requestUrl = new URL(request.url());
    if (
      requestUrl.hostname !== '127.0.0.1' ||
      requestUrl.port !== '8081' ||
      request.method() !== 'POST'
    ) {
      await route.continue();
      return;
    }

    const body = request.postData() ?? '';
    observedEmulatorPosts.push(`${request.url()} body=${body.slice(0, 500)}`);
    if (!isFirestoreCommit(body)) {
      await route.continue();
      return;
    }

    commitBodies.push(decodeCommitBody(body));
    if (droppedCommittedResponses > 0) {
      await route.continue();
      return;
    }

    // Let the real Emulator commit the create, then lose only the browser-side
    // acknowledgement. Firestore SDK should rerun the transaction callback,
    // observe createOperationId, and commit a VerifyMutation on the retry.
    const response = await route.fetch();
    committedResponseStatuses.push(response.status());
    droppedCommittedResponses += 1;
    await route.abort('connectionreset');
  });

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { db },
      { syncOutboxTable },
      { processSyncOutbox },
      { doc, getDoc },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
      import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
    ]);

    const now = new Date();
    const operationId = `sdk-self-recovery-${uniqueId}`;
    const remoteId = `sdk-self-recovery-vehicle-${uniqueId}`;
    const payload = {
      userId: uid,
      nickname: `SDK self recovery ${uniqueId}`,
      revision: 1,
      lifecycle: 'active',
      createdAt: now,
      updatedAt: now,
    };
    const sequence = await syncOutboxTable.add({
      operationId,
      userId: uid,
      entityType: 'vehicle',
      localId: `sdk-self-recovery-local-${uniqueId}`,
      remoteId,
      operationType: 'create',
      payload,
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });

    const workerResult = await processSyncOutbox(uid, 1, new Date(), ['vehicle']);
    const row = await syncOutboxTable.get(sequence);
    const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
    const remote = snapshot.exists() ? snapshot.data() : null;

    return {
      workerResult,
      row: {
        status: row?.status,
        attemptCount: row?.attemptCount,
        operationId: row?.operationId,
        payload: row?.payload,
      },
      remote: remote
        ? {
            userId: remote.userId,
            nickname: remote.nickname,
            revision: remote.revision,
            createOperationId: remote.createOperationId,
            lastMutationOperationId: remote.lastMutationOperationId,
          }
        : null,
    };
  }, { uid, uniqueId });

  expect(
    droppedCommittedResponses,
    `No committed Firestore write request was intercepted. Observed Emulator POSTs: ${observedEmulatorPosts.join(' | ')}`,
  ).toBe(1);
  expect(committedResponseStatuses).toEqual([200]);
  expect(commitBodies).toHaveLength(2);
  expect(commitBodies[0]).toMatch(/"update"\\s*:/);
  expect(commitBodies[1]).toMatch(/"verify"\\s*:/);
  expect(result.workerResult).toMatchObject({
    claimed: 1,
    completed: 1,
    ambiguous: 0,
    blocked: 0,
  });
  expect(result.row).toMatchObject({
    status: 'acknowledged',
    attemptCount: 1,
    operationId: `sdk-self-recovery-${uniqueId}`,
  });
  expect(result.remote).toMatchObject({
    userId: uid,
    nickname: `SDK self recovery ${uniqueId}`,
    revision: 1,
    createOperationId: `sdk-self-recovery-${uniqueId}`,
    lastMutationOperationId: `sdk-self-recovery-${uniqueId}`,
  });
  expect(result.row.payload).toMatchObject({
    userId: uid,
    nickname: `SDK self recovery ${uniqueId}`,
    revision: 1,
    lifecycle: 'active',
  });
});

test('outbox worker recovers after Firestore SDK exhausts transaction retries on lost responses', async ({ page }) => {
  test.setTimeout(60_000);
  const { uid, uniqueId } = await prepareAuthenticatedAccount(page, 'sdk-worker-recovery');

  let dropCommittedResponses = true;
  const droppedCommittedResponses: number[] = [];
  const committedResponseStatuses: number[] = [];
  const commitBodies: string[] = [];
  const observedEmulatorPosts: string[] = [];

  await page.context().route('**/*', async (route) => {
    const request = route.request();
    const requestUrl = new URL(request.url());
    if (
      requestUrl.hostname !== '127.0.0.1' ||
      requestUrl.port !== '8081' ||
      request.method() !== 'POST'
    ) {
      await route.continue();
      return;
    }

    const body = request.postData() ?? '';
    observedEmulatorPosts.push(`${request.url()} body=${body.slice(0, 500)}`);
    if (!isFirestoreCommit(body)) {
      await route.continue();
      return;
    }

    commitBodies.push(decodeCommitBody(body));
    if (!dropCommittedResponses) {
      await route.continue();
      return;
    }

    // Lose every Commit response during this one worker delivery. The first
    // transaction attempt creates the Vehicle; later SDK attempts read its
    // immutable receipt and send Verify mutations. Five failed Commit
    // acknowledgements should exhaust Firestore's default maxAttempts=5.
    const response = await route.fetch();
    committedResponseStatuses.push(response.status());
    droppedCommittedResponses.push(droppedCommittedResponses.length + 1);
    await route.abort('connectionreset');
  });

  const first = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { db },
      { syncOutboxTable },
      { processSyncOutbox },
      { doc, getDoc },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
      import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
    ]);

    const now = new Date();
    const operationId = `sdk-worker-recovery-${uniqueId}`;
    const remoteId = `sdk-worker-recovery-vehicle-${uniqueId}`;
    const payload = {
      userId: uid,
      nickname: `SDK worker recovery ${uniqueId}`,
      revision: 1,
      lifecycle: 'active',
      createdAt: now,
      updatedAt: now,
    };
    const sequence = await syncOutboxTable.add({
      operationId,
      userId: uid,
      entityType: 'vehicle',
      localId: `sdk-worker-recovery-local-${uniqueId}`,
      remoteId,
      operationType: 'create',
      payload,
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });

    const workerResult = await processSyncOutbox(uid, 1, new Date(), ['vehicle']);
    const row = await syncOutboxTable.get(sequence);
    const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
    const remote = snapshot.exists() ? snapshot.data() : null;

    return {
      sequence,
      operationId,
      remoteId,
      workerResult,
      row: {
        status: row?.status,
        attemptCount: row?.attemptCount,
        operationId: row?.operationId,
        payload: row?.payload,
        leaseExpiresAt: row?.leaseExpiresAt?.toISOString(),
      },
      remote: remote
        ? {
            userId: remote.userId,
            nickname: remote.nickname,
            revision: remote.revision,
            createOperationId: remote.createOperationId,
            lastMutationOperationId: remote.lastMutationOperationId,
          }
        : null,
    };
  }, { uid, uniqueId });

  expect(
    droppedCommittedResponses,
    `Expected Firestore SDK to exhaust its transaction attempts. Observed Emulator POSTs: ${observedEmulatorPosts.join(' | ')}`,
  ).toHaveLength(5);
  expect(committedResponseStatuses).toEqual([200, 200, 200, 200, 200]);
  expect(commitBodies).toHaveLength(5);
  expect(commitBodies[0]).toMatch(/"update"\\s*:/);
  for (const retryCommitBody of commitBodies.slice(1)) {
    expect(retryCommitBody).toMatch(/"verify"\\s*:/);
  }
  expect(first.workerResult).toMatchObject({
    claimed: 1,
    completed: 0,
    ambiguous: 1,
    blocked: 0,
  });
  expect(first.row).toMatchObject({
    status: 'inFlight',
    attemptCount: 1,
    operationId: first.operationId,
  });
  expect(first.remote).toMatchObject({
    userId: uid,
    nickname: `SDK worker recovery ${uniqueId}`,
    revision: 1,
    createOperationId: first.operationId,
    lastMutationOperationId: first.operationId,
  });

  // Stop injecting transport loss. Expire the durable worker lease and replay
  // the exact same operation. The adapter must acknowledge the existing
  // receipt without creating another Vehicle.
  dropCommittedResponses = false;
  const recovered = await page.evaluate(async ({ uid, sequence, remoteId }) => {
    const [
      { db },
      { syncOutboxTable },
      { processSyncOutbox },
      { doc, getDoc },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
      import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
    ]);

    await syncOutboxTable.update(sequence, {
      leaseExpiresAt: new Date(Date.now() - 1000),
    });
    const workerResult = await processSyncOutbox(uid, 1, new Date(), ['vehicle']);
    const row = await syncOutboxTable.get(sequence);
    const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
    const remote = snapshot.exists() ? snapshot.data() : null;

    return {
      workerResult,
      row: {
        status: row?.status,
        attemptCount: row?.attemptCount,
        operationId: row?.operationId,
        payload: row?.payload,
      },
      remote: remote
        ? {
            userId: remote.userId,
            nickname: remote.nickname,
            revision: remote.revision,
            createOperationId: remote.createOperationId,
            lastMutationOperationId: remote.lastMutationOperationId,
          }
        : null,
    };
  }, { uid, sequence: first.sequence, remoteId: first.remoteId });

  expect(recovered.workerResult).toMatchObject({
    claimed: 1,
    completed: 1,
    ambiguous: 0,
    blocked: 0,
  });
  expect(recovered.row).toMatchObject({
    status: 'acknowledged',
    attemptCount: 2,
    operationId: first.operationId,
  });
  expect(recovered.remote).toEqual(first.remote);
  expect(recovered.row.payload).toEqual(first.row.payload);
  expect(recovered.row.operationId).toBe(first.row.operationId);
  expect(commitBodies).toHaveLength(6);
  expect(commitBodies[5]).toMatch(/"verify"\\s*:/);
});
