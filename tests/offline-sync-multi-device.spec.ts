import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('independent browser devices replay their own outboxes and observe the same account cloud state', async ({
  browser,
}) => {
  const uniqueId = Date.now().toString();
  const email = `multi-device-${uniqueId}@example.com`;
  const password = 'password123';
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the multi-device test account');

  const deviceA = await browser.newContext();
  const deviceB = await browser.newContext();

  try {
    const pageA = await deviceA.newPage();
    const pageB = await deviceB.newPage();

    // Separate BrowserContexts model separate devices: neither localStorage nor
    // IndexedDB is shared, while both Firebase sessions belong to one account.
    await signInTestUser(pageA, email, password);
    await signInTestUser(pageB, email, password);
    await Promise.all([pageA.goto('/'), pageB.goto('/')]);
    await Promise.all([pageA.goto('/robots.txt'), pageB.goto('/robots.txt')]);

    const [uidA, uidB] = await Promise.all([
      pageA.evaluate(async () => {
        const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
        await auth.authStateReady();
        return auth.currentUser?.uid ?? null;
      }),
      pageB.evaluate(async () => {
        const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
        await auth.authStateReady();
        return auth.currentUser?.uid ?? null;
      }),
    ]);

    expect(uidA).toBe(user.localId);
    expect(uidB).toBe(user.localId);

    const replayOnDevice = (page: typeof pageA, device: 'A' | 'B') =>
      page.evaluate(async ({ uid, uniqueId, device }) => {
        const [
          { auth, db },
          { syncOutboxTable },
          { processSyncOutbox },
          { doc, getDoc },
        ] = await Promise.all([
          import(/* @vite-ignore */ '/src/services/firebase.ts'),
          import(/* @vite-ignore */ '/src/services/localDb.ts'),
          import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
          import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
        ]);

        if (auth.currentUser?.uid !== uid) {
          throw new Error('Device worker must run under the expected authenticated account');
        }

        const now = new Date();
        const operationId = `multi-device-${device}-${uniqueId}`;
        const remoteId = `multi-device-vehicle-${device}-${uniqueId}`;
        const payload = {
          userId: uid,
          nickname: `Multi-device ${device} ${uniqueId}`,
          revision: 1,
          lifecycle: 'active',
          createdAt: now,
          updatedAt: now,
        };

        const sequence = await syncOutboxTable.add({
          operationId,
          userId: uid,
          entityType: 'vehicle',
          localId: `local-${device}-${uniqueId}`,
          remoteId,
          operationType: 'create',
          payload,
          createdAt: now,
          status: 'pending',
          attemptCount: 0,
        });

        const workerResult = await processSyncOutbox(uid, 1, new Date(), ['vehicle']);
        const localRows = await syncOutboxTable.toArray();
        const localRow = await syncOutboxTable.get(sequence);
        const snapshot = await getDoc(doc(db, 'vehicles', remoteId));

        return {
          operationId,
          remoteId,
          localOperationIds: localRows.map((row) => row.operationId),
          localStatus: localRow?.status,
          localAttemptCount: localRow?.attemptCount,
          workerResult,
          remote: snapshot.exists()
            ? {
                userId: snapshot.data().userId,
                nickname: snapshot.data().nickname,
                createOperationId: snapshot.data().createOperationId,
              }
            : null,
        };
      }, { uid: user.localId, uniqueId, device });

    const [resultA, resultB] = await Promise.all([
      replayOnDevice(pageA, 'A'),
      replayOnDevice(pageB, 'B'),
    ]);

    for (const result of [resultA, resultB]) {
      expect(result.workerResult).toMatchObject({ claimed: 1, completed: 1, blocked: 0 });
      expect(result.localStatus).toBe('acknowledged');
      expect(result.localAttemptCount).toBe(1);
      expect(result.remote).toMatchObject({
        userId: user.localId,
        createOperationId: result.operationId,
      });
    }

    // Prove the local outboxes are isolated, rather than two tabs sharing one
    // IndexedDB database, while the resulting cloud state is account-visible.
    expect(resultA.localOperationIds).toEqual([resultA.operationId]);
    expect(resultB.localOperationIds).toEqual([resultB.operationId]);
    expect(resultA.operationId).not.toBe(resultB.operationId);

    const [cloudFromA, cloudFromB] = await Promise.all([
      pageA.evaluate(async ({ ids }) => {
        const [{ db }, { doc, getDoc }] = await Promise.all([
          import(/* @vite-ignore */ '/src/services/firebase.ts'),
          import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
        ]);
        const snapshots = await Promise.all(
          ids.map((id) => getDoc(doc(db, 'vehicles', id))),
        );
        return snapshots.map((snapshot) => snapshot.exists() ? snapshot.data().userId : null);
      }, { ids: [resultA.remoteId, resultB.remoteId] }),
      pageB.evaluate(async ({ ids }) => {
        const [{ db }, { doc, getDoc }] = await Promise.all([
          import(/* @vite-ignore */ '/src/services/firebase.ts'),
          import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
        ]);
        const snapshots = await Promise.all(
          ids.map((id) => getDoc(doc(db, 'vehicles', id))),
        );
        return snapshots.map((snapshot) => snapshot.exists() ? snapshot.data().userId : null);
      }, { ids: [resultA.remoteId, resultB.remoteId] }),
    ]);

    expect(cloudFromA).toEqual([user.localId, user.localId]);
    expect(cloudFromB).toEqual([user.localId, user.localId]);
  } finally {
    await Promise.all([deviceA.close(), deviceB.close()]);
  }
});
