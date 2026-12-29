import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('production outbox recovers safely across pre-send, post-commit response-loss, and local-ACK failures', async ({
  page,
}) => {
  const uniqueId = Date.now().toString();
  const email = `fault-injection-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the fault-injection test account');
  await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  // Unmount the app's automatic sync runtime before constructing deterministic
  // outbox rows, preventing a background worker from consuming the injected work.
  await page.goto('/robots.txt');
  const authenticatedUid = await page.evaluate(async () => {
    const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
    await auth.authStateReady();
    return auth.currentUser?.uid ?? null;
  });
  expect(authenticatedUid).toBe(user.localId);

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { db },
      { syncOutboxTable },
      { processSyncOutboxWithDeliveryForTesting },
      { deliverVehicleMutation },
      { doc, getDoc },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/localDb.ts'),
      import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
    ]);

    type Operation = {
      sequence: number;
      operationId: string;
      userId: string;
      entityType: 'vehicle';
      localId: string;
      remoteId: string;
      operationType: 'create';
      payload: Record<string, unknown>;
      createdAt: Date;
      status: 'pending' | 'inFlight' | 'acknowledged';
      attemptCount: number;
    };

    const seed = async (label: string): Promise<Operation> => {
      const now = new Date();
      const operationId = `fault-${label}-${uniqueId}`;
      const remoteId = `fault-vehicle-${label}-${uniqueId}`;
      const payload = {
        userId: uid,
        nickname: `Fault injection ${label} ${uniqueId}`,
        revision: 1,
        lifecycle: 'active',
        createdAt: now,
        updatedAt: now,
      };
      const sequence = await syncOutboxTable.add({
        operationId,
        userId: uid,
        entityType: 'vehicle',
        localId: `fault-local-${label}`,
        remoteId,
        operationType: 'create',
        payload,
        createdAt: now,
        status: 'pending',
        attemptCount: 0,
      });
      return {
        sequence,
        operationId,
        userId: uid,
        entityType: 'vehicle',
        localId: `fault-local-${label}`,
        remoteId,
        operationType: 'create',
        payload,
        createdAt: now,
        status: 'pending',
        attemptCount: 0,
      };
    };

    const expireLease = async (sequence: number) => {
      await syncOutboxTable.update(sequence, {
        leaseExpiresAt: new Date(Date.now() - 1000),
      });
    };

    const readState = async (operation: Operation) => {
      const row = await syncOutboxTable.get(operation.sequence);
      const snapshot = await getDoc(doc(db, 'vehicles', operation.remoteId));
      const data = snapshot.exists() ? snapshot.data() : null;
      const remote = data
        ? {
            userId: data.userId,
            nickname: data.nickname,
            revision: data.revision,
            createOperationId: data.createOperationId,
          }
        : null;
      return {
        status: row?.status,
        attemptCount: row?.attemptCount,
        operationId: row?.operationId,
        payload: row?.payload,
        remote,
      };
    };

    // Fault 1: request never reaches the remote adapter/server. The worker must
    // preserve the inFlight operation and retry the same durable intent later.
    const beforeSend = await seed('before-send');
    const beforeSendAttempt = await processSyncOutboxWithDeliveryForTesting(
      uid,
      1,
      new Date(),
      async () => {
        throw Object.assign(new Error('Injected failure before remote send'), {
          code: 'unavailable',
        });
      },
      ['vehicle'],
    );
    const beforeSendAfterFailure = await readState(beforeSend);
    await expireLease(beforeSend.sequence);
    const beforeSendRetry = await processSyncOutboxWithDeliveryForTesting(
      uid,
      1,
      new Date(),
      (entry) => deliverVehicleMutation(db, entry as never),
      ['vehicle'],
    );
    const beforeSendFinal = await readState(beforeSend);

    // Fault 2: Firestore commits successfully, but the acknowledgement is lost
    // before the worker receives it. Retrying the same operation must return
    // the existing receipt rather than applying a second business effect.
    const afterCommit = await seed('after-commit');
    const afterCommitAttempt = await processSyncOutboxWithDeliveryForTesting(
      uid,
      1,
      new Date(),
      async (entry) => {
        await deliverVehicleMutation(db, entry as never);
        throw Object.assign(new Error('Injected response loss after Firestore commit'), {
          code: 'unavailable',
        });
      },
      ['vehicle'],
    );
    const afterCommitAfterFailure = await readState(afterCommit);
    await expireLease(afterCommit.sequence);
    let retryReceipt: unknown = null;
    const afterCommitRetry = await processSyncOutboxWithDeliveryForTesting(
      uid,
      1,
      new Date(),
      async (entry) => {
        retryReceipt = await deliverVehicleMutation(db, entry as never);
        return retryReceipt as { revision?: number };
      },
      ['vehicle'],
    );
    const afterCommitFinal = await readState(afterCommit);

    // Fault 3: remote delivery returns successfully, but the local Dexie ACK
    // transaction fails. This must not be misclassified as a permanent
    // delivery error or converted to blocked; the lease must remain recoverable.
    const ackFailure = await seed('ack-failure');
    const table = syncOutboxTable as unknown as {
      update: (key: number, changes: Record<string, unknown>) => Promise<number>;
    };
    const originalUpdate = table.update.bind(table);
    let injectedAckFailure = false;
    table.update = async (key, changes) => {
      if (!injectedAckFailure && changes.status === 'acknowledged') {
        injectedAckFailure = true;
        throw new Error('Injected IndexedDB ACK transaction failure');
      }
      return originalUpdate(key, changes);
    };
    let ackFailureAttempt;
    try {
      ackFailureAttempt = await processSyncOutboxWithDeliveryForTesting(
        uid,
        1,
        new Date(),
        (entry) => deliverVehicleMutation(db, entry as never),
        ['vehicle'],
      );
    } finally {
      table.update = originalUpdate;
    }
    const ackFailureAfterFailure = await readState(ackFailure);
    await expireLease(ackFailure.sequence);
    let ackRetryReceipt: unknown = null;
    const ackFailureRetry = await processSyncOutboxWithDeliveryForTesting(
      uid,
      1,
      new Date(),
      async (entry) => {
        ackRetryReceipt = await deliverVehicleMutation(db, entry as never);
        return ackRetryReceipt as { revision?: number };
      },
      ['vehicle'],
    );
    const ackFailureFinal = await readState(ackFailure);

    return {
      beforeSend: {
        first: beforeSendAttempt,
        afterFailure: beforeSendAfterFailure,
        retry: beforeSendRetry,
        final: beforeSendFinal,
      },
      afterCommit: {
        first: afterCommitAttempt,
        afterFailure: afterCommitAfterFailure,
        retry: afterCommitRetry,
        retryReceipt,
        final: afterCommitFinal,
      },
      ackFailure: {
        first: ackFailureAttempt,
        afterFailure: ackFailureAfterFailure,
        retry: ackFailureRetry,
        retryReceipt: ackRetryReceipt,
        final: ackFailureFinal,
        injected: injectedAckFailure,
      },
    };
  }, { uid: user.localId, uniqueId });

  expect(result.beforeSend.first).toMatchObject({ claimed: 1, ambiguous: 1, completed: 0 });
  expect(result.beforeSend.afterFailure).toMatchObject({
    status: 'inFlight',
    attemptCount: 1,
    operationId: `fault-before-send-${uniqueId}`,
    remote: null,
  });
  expect(result.beforeSend.retry).toMatchObject({ claimed: 1, completed: 1, ambiguous: 0 });
  expect(result.beforeSend.final).toMatchObject({
    status: 'acknowledged',
    attemptCount: 2,
    remote: {
      userId: user.localId,
      nickname: `Fault injection before-send ${uniqueId}`,
      revision: 1,
      createOperationId: `fault-before-send-${uniqueId}`,
    },
  });
  expect(result.beforeSend.final.operationId).toBe(result.beforeSend.afterFailure.operationId);
  expect(result.beforeSend.final.payload).toEqual(result.beforeSend.afterFailure.payload);

  expect(result.afterCommit.first).toMatchObject({ claimed: 1, ambiguous: 1, completed: 0 });
  expect(result.afterCommit.afterFailure).toMatchObject({
    status: 'inFlight',
    attemptCount: 1,
    operationId: `fault-after-commit-${uniqueId}`,
    remote: {
      revision: 1,
      createOperationId: `fault-after-commit-${uniqueId}`,
    },
  });
  expect(result.afterCommit.retry).toMatchObject({ claimed: 1, completed: 1, ambiguous: 0 });
  expect(result.afterCommit.retryReceipt).toMatchObject({
    status: 'acknowledged',
    revision: 1,
    alreadyApplied: true,
  });
  expect(result.afterCommit.final).toMatchObject({
    status: 'acknowledged',
    attemptCount: 2,
    remote: {
      revision: 1,
      createOperationId: `fault-after-commit-${uniqueId}`,
    },
  });
  expect(result.afterCommit.final.operationId).toBe(result.afterCommit.afterFailure.operationId);
  expect(result.afterCommit.final.payload).toEqual(result.afterCommit.afterFailure.payload);

  expect(result.ackFailure.injected).toBe(true);
  expect(result.ackFailure.first).toMatchObject({ claimed: 1, ambiguous: 1, completed: 0, blocked: 0 });
  expect(result.ackFailure.afterFailure).toMatchObject({
    status: 'inFlight',
    attemptCount: 1,
    remote: {
      revision: 1,
      createOperationId: `fault-ack-failure-${uniqueId}`,
    },
  });
  expect(result.ackFailure.retry).toMatchObject({ claimed: 1, completed: 1, ambiguous: 0 });
  expect(result.ackFailure.retryReceipt).toMatchObject({
    status: 'acknowledged',
    revision: 1,
    alreadyApplied: true,
  });
  expect(result.ackFailure.final).toMatchObject({
    status: 'acknowledged',
    attemptCount: 2,
    remote: {
      revision: 1,
      createOperationId: `fault-ack-failure-${uniqueId}`,
    },
  });
  expect(result.ackFailure.final.operationId).toBe(result.ackFailure.afterFailure.operationId);
  expect(result.ackFailure.final.payload).toEqual(result.ackFailure.afterFailure.payload);
});
