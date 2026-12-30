import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

// Playwright cannot reliably route requests owned by a service worker. Keep
// this transport-boundary test on the page network path so the injected reset
// reaches the actual Firebase SDK request.
test.use({ serviceWorkers: 'block' });

test('Firestore SDK retries safely when committed write responses are lost at the browser transport boundary', async ({
  page,
}) => {
  const uniqueId = Date.now().toString();
  const email = `sdk-response-loss-${uniqueId}@example.com`;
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

  let droppedCommittedResponses = 0;
  const committedResponseStatuses: number[] = [];
  const firestorePostRequests: string[] = [];
  await page.context().route('**/*', async (route) => {
    const request = route.request();
    const requestUrl = new URL(request.url());
    if (requestUrl.hostname !== '127.0.0.1' || requestUrl.port !== '8081' || request.method() !== 'POST') {
      await route.continue();
      return;
    }

    const body = request.postData() ?? '';
    firestorePostRequests.push(`${request.url()} body=${body.slice(0, 500)}`);
    // Identify the transaction commit by its serialized writes payload. This
    // avoids assuming the Emulator uses the production WebChannel URL shape.
    let decodedBody = body;
    try {
      decodedBody = decodeURIComponent(body.replace(/\+/g, ' '));
    } catch {
      // Keep the original body when it is not URL-encoded.
    }
    if (!/"writes"\s*:|writes%22%3A/i.test(decodedBody)) {
      await route.continue();
      return;
    }

    // Inject one lost acknowledgement only. Subsequent commit requests must
    // reach the browser so the retry can observe the durable remote receipt
    // and complete normally instead of being made ambiguous a second time.
    if (droppedCommittedResponses > 0) {
      await route.continue();
      return;
    }

    // Forward the real Firebase SDK commit to Firestore Emulator and wait for
    // its response, proving the server processed the write. Then reset the
    // browser-facing connection so the SDK cannot observe that acknowledgement.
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
    const operationId = `sdk-response-loss-${uniqueId}`;
    const remoteId = `sdk-response-loss-vehicle-${uniqueId}`;
    const payload = {
      userId: uid,
      nickname: `SDK response loss ${uniqueId}`,
      revision: 1,
      lifecycle: 'active',
      createdAt: now,
      updatedAt: now,
    };
    const sequence = await syncOutboxTable.add({
      operationId,
      userId: uid,
      entityType: 'vehicle',
      localId: `sdk-response-loss-local-${uniqueId}`,
      remoteId,
      operationType: 'create',
      payload,
      createdAt: now,
      status: 'pending',
      attemptCount: 0,
    });

    const firstAttempt = await processSyncOutbox(uid, 1, new Date(), ['vehicle']);
    const rowAfterLostResponse = await syncOutboxTable.get(sequence);
    const remoteAfterLostResponse = await getDoc(doc(db, 'vehicles', remoteId));
    const remoteData = remoteAfterLostResponse.exists() ? remoteAfterLostResponse.data() : null;

    // Reclaim only after the lease expires. The same durable operation must
    // replay unchanged and resolve against the remote create receipt.
    await syncOutboxTable.update(sequence, {
      leaseExpiresAt: new Date(Date.now() - 1000),
    });
    const retry = await processSyncOutbox(uid, 1, new Date(), ['vehicle']);
    const finalRow = await syncOutboxTable.get(sequence);
    const finalSnapshot = await getDoc(doc(db, 'vehicles', remoteId));
    const finalData = finalSnapshot.exists() ? finalSnapshot.data() : null;

    return {
      firstAttempt,
      retry,
      before: {
        status: rowAfterLostResponse?.status,
        attemptCount: rowAfterLostResponse?.attemptCount,
        operationId: rowAfterLostResponse?.operationId,
        payload: rowAfterLostResponse?.payload,
        remote: remoteData
          ? {
              userId: remoteData.userId,
              nickname: remoteData.nickname,
              revision: remoteData.revision,
              createOperationId: remoteData.createOperationId,
              lastMutationOperationId: remoteData.lastMutationOperationId,
            }
          : null,
      },
      after: {
        status: finalRow?.status,
        attemptCount: finalRow?.attemptCount,
        operationId: finalRow?.operationId,
        payload: finalRow?.payload,
        remote: finalData
          ? {
              userId: finalData.userId,
              nickname: finalData.nickname,
              revision: finalData.revision,
              createOperationId: finalData.createOperationId,
              lastMutationOperationId: finalData.lastMutationOperationId,
            }
          : null,
      },
    };
  }, { uid: user.localId, uniqueId });

  expect(droppedCommittedResponses, `No committed Firestore write request was intercepted. Observed Emulator POSTs: ${firestorePostRequests.join(' | ')}`).toBe(1);
  expect(committedResponseStatuses).toEqual([200]);
  expect(result.firstAttempt).toMatchObject({
    claimed: 1,
    completed: 0,
    ambiguous: 1,
    blocked: 0,
  });
  expect(result.before).toMatchObject({
    status: 'inFlight',
    attemptCount: 1,
    operationId: `sdk-response-loss-${uniqueId}`,
    remote: {
      userId: user.localId,
      nickname: `SDK response loss ${uniqueId}`,
      revision: 1,
      createOperationId: `sdk-response-loss-${uniqueId}`,
      lastMutationOperationId: `sdk-response-loss-${uniqueId}`,
    },
  });
  expect(result.retry).toMatchObject({
    claimed: 1,
    completed: 1,
    ambiguous: 0,
    blocked: 0,
  });
  expect(result.after).toMatchObject({
    status: 'acknowledged',
    attemptCount: 2,
    operationId: `sdk-response-loss-${uniqueId}`,
    remote: {
      userId: user.localId,
      nickname: `SDK response loss ${uniqueId}`,
      revision: 1,
      createOperationId: `sdk-response-loss-${uniqueId}`,
      lastMutationOperationId: `sdk-response-loss-${uniqueId}`,
    },
  });
  expect(result.after.operationId).toBe(result.before.operationId);
  expect(result.after.payload).toEqual(result.before.payload);
  expect(result.after.remote).toEqual(result.before.remote);
});
