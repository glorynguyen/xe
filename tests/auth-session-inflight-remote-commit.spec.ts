import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test.use({ serviceWorkers: 'block' });

test('same-UID reauth fences a worker whose Firestore commit completes after the session changes', async ({ page }) => {
  test.setTimeout(60_000);
  const uniqueId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `inflight-session-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the in-flight session test account');
  await signInTestUser(page, email, password);
  await page.goto('/');

  await page.waitForFunction(async () => {
    const [{ auth }, { getAuthSessionGeneration }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/authSession.ts'),
    ]);
    await auth.authStateReady();
    return Boolean(auth.currentUser?.uid) && getAuthSessionGeneration() > 0;
  });
  const initialGeneration = await page.evaluate(async () => {
    const { getAuthSessionGeneration } = await import(/* @vite-ignore */ '/src/services/authSession.ts');
    return getAuthSessionGeneration();
  });

  let releaseCommitResponse!: () => void;
  let signalRemoteCommit!: () => void;
  const responseRelease = new Promise<void>((resolve) => { releaseCommitResponse = resolve; });
  const remoteCommitObserved = new Promise<void>((resolve) => { signalRemoteCommit = resolve; });
  let delayedCommitResponse = false;
  const expectedRemoteId = `auth-session-inflight-vehicle-${uniqueId}`;
  const committedStatuses: number[] = [];
  const commitBodies: string[] = [];
  const observedEmulatorPosts: string[] = [];

  function decodeCommitBody(body: string): string {
    try {
      return decodeURIComponent(body.replace(/\+/g, ' '));
    } catch {
      return body;
    }
  }

  function isFirestoreCommit(body: string): boolean {
    const decoded = decodeCommitBody(body);
    return /"writes"\s*:|writes%22%3A/i.test(decoded);
  }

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
    let decoded = body;
    try {
      decoded = decodeURIComponent(body.replace(/\\+/g, ' '));
    } catch {
      // Keep the original body if it is not URL-encoded.
    }
    if (!/"writes"\\s*:|writes%22%3A/i.test(decoded) || !decoded.includes(expectedRemoteId)) {
      await route.continue();
      return;
    }

    const response = await route.fetch();
    committedStatuses.push(response.status());
    commitBodies.push(decoded);
    if (!delayedCommitResponse) {
      delayedCommitResponse = true;
      // The Emulator has committed the write. Hold the successful response
      // until the same UID has completed sign-out/sign-in in the browser.
      signalRemoteCommit();
      await responseRelease;
    }
    await route.fulfill({ response });
  });

  const started = await page.evaluate(async ({ uid, uniqueId }) => {
    const [{ db }, { syncOutboxTable }, { processSyncOutbox }, { getAuthSessionGeneration }] =
      await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/localDb.ts'),
        import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
        import(/* @vite-ignore */ '/src/services/authSession.ts'),
      ]);

    const now = new Date();
    const operationId = `auth-session-inflight-${uniqueId}`;
    const remoteId = `auth-session-inflight-vehicle-${uniqueId}`;
    const payload = {
      userId: uid,
      nickname: `Auth session in-flight ${uniqueId}`,
      revision: 1,
      lifecycle: 'active',
      createdAt: now,
      updatedAt: now,
    };
    const sequence = await syncOutboxTable.add({
      operationId,
      userId: uid,
      entityType: 'vehicle',
      localId: `auth-session-local-${uniqueId}`,
      remoteId,
      operationType: 'create',
      payload,
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });

    const generation = getAuthSessionGeneration();
    const workerPromise = processSyncOutbox(uid, 1, new Date(), ['vehicle'], generation);
    Object.assign(window, { __authSessionInflightWorker: workerPromise });
    return { sequence, operationId, remoteId, payload, generation };
  }, { uid: user.localId, uniqueId });

  expect(started.generation).toBe(initialGeneration);
  await remoteCommitObserved;

  expect(
    committedStatuses,
    `No matching Firestore commit was intercepted. Observed Emulator POSTs: ${observedEmulatorPosts.join(' | ')}`,
  ).toEqual([200]);
  expect(commitBodies).toHaveLength(1);
  expect(commitBodies[0]).toMatch(/"update"\\s*:/);

  // Sign out and back in as the exact same UID while the successful Firestore
  // response is still withheld from the old worker.
  await page.evaluate(async ({ email, password }) => {
    const [{ auth }, { signOut, signInWithEmailAndPassword }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/tests/fixtures/firebase-auth-browser.ts'),
    ]);
    await signOut(auth);
    const credential = await signInWithEmailAndPassword(auth, email, password);
    if (!credential.user?.uid) throw new Error('Same-UID reauthentication did not complete');
  }, { email, password });

  await page.waitForFunction(async (previousGeneration) => {
    const { getAuthSessionGeneration } = await import(/* @vite-ignore */ '/src/services/authSession.ts');
    return getAuthSessionGeneration() >= previousGeneration + 2;
  }, initialGeneration);

  releaseCommitResponse();

  const firstAttempt = await page.evaluate(async ({ sequence }) => {
    const { syncOutboxTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const worker = (window as Window & {
      __authSessionInflightWorker?: Promise<{
        stale: number; completed: number; ambiguous: number; claimed: number;
      }>;
    }).__authSessionInflightWorker;
    if (!worker) throw new Error('The original outbox worker promise was not retained');
    const workerResult = await worker;
    const row = await syncOutboxTable.get(sequence);
    return {
      workerResult,
      row: {
        status: row?.status,
        attemptCount: row?.attemptCount,
        operationId: row?.operationId,
        payload: row?.payload,
        claimToken: row?.claimToken,
      },
    };
  }, { sequence: started.sequence });

  expect(firstAttempt.workerResult).toMatchObject({
    claimed: 1,
    completed: 0,
    stale: 1,
    ambiguous: 0,
  });
  expect(firstAttempt.row).toMatchObject({
    status: 'inFlight',
    attemptCount: 1,
    operationId: started.operationId,
    payload: started.payload,
  });
  expect(firstAttempt.row.claimToken).toBeTruthy();

  const remoteAfterOldWorker = await page.evaluate(async ({ remoteId }) => {
    const [{ db }, { doc, getDoc }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
    ]);
    const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
    if (!snapshot.exists()) return null;
    const data = snapshot.data();
    return {
      userId: data.userId,
      nickname: data.nickname,
      revision: data.revision,
      createOperationId: data.createOperationId,
      lastMutationOperationId: data.lastMutationOperationId,
    };
  }, { remoteId: started.remoteId });

  expect(remoteAfterOldWorker).toMatchObject({
    userId: user.localId,
    nickname: `Auth session in-flight ${uniqueId}`,
    revision: 1,
    createOperationId: started.operationId,
    lastMutationOperationId: started.operationId,
  });

  // Reclaim only after lease expiry. The new auth session replays the exact
  // durable operation; the adapter must recognize the remote create receipt.
  const recovered = await page.evaluate(async ({ uid, sequence, remoteId }) => {
    const [{ db }, { syncOutboxTable }, { processSyncOutbox }, { doc, getDoc }] =
      await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/localDb.ts'),
        import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
        import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
      ]);

    await syncOutboxTable.update(sequence, { leaseExpiresAt: new Date(Date.now() - 1000) });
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
  }, { uid: user.localId, sequence: started.sequence, remoteId: started.remoteId });

  expect(recovered.workerResult).toMatchObject({
    claimed: 1,
    completed: 1,
    stale: 0,
    ambiguous: 0,
    blocked: 0,
  });
  expect(recovered.row).toMatchObject({
    status: 'acknowledged',
    attemptCount: 2,
    operationId: started.operationId,
    payload: started.payload,
  });
  expect(recovered.remote).toEqual(remoteAfterOldWorker);
  expect(commitBodies).toHaveLength(2);
  expect(commitBodies[1]).toMatch(/"verify"\\s*:/);
});
