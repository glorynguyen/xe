import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('Vehicle Rebase requires a fresh review after a concurrent remote revision and replays the replacement', async ({
  browser,
}) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-conflict-rebase-${uniqueId}@example.com`;
  const password = 'password123';
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');

  const deviceA = await browser.newContext();
  const deviceB = await browser.newContext();

  try {
    const pageA = await deviceA.newPage();
    const pageB = await deviceB.newPage();
    await Promise.all([
      signInTestUser(pageA, email, password),
      signInTestUser(pageB, email, password),
    ]);
    await Promise.all([pageA.goto('/robots.txt'), pageB.goto('/robots.txt')]);

    const uids = await Promise.all([pageA, pageB].map((page) => page.evaluate(async () => {
      const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
      await auth.authStateReady();
      return auth.currentUser?.uid ?? null;
    })));
    expect(uids).toEqual([user.localId, user.localId]);

    const remoteId = `vehicle-conflict-rebase-${uniqueId}`;
    await pageA.evaluate(async ({ uid, remoteId, uniqueId }) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      await deliverVehicleMutation(db, {
        operationId: `rebase-baseline-${uniqueId}`,
        userId: uid,
        entityType: 'vehicle',
        remoteId,
        operationType: 'create',
        payload: {
          userId: uid,
          nickname: `Baseline ${uniqueId}`,
          model: 'Toyota Camry',
          year: 2024,
          revision: 1,
          lifecycle: 'active',
          createdAt: new Date('2026-12-31T02:00:00.000Z'),
          updatedAt: new Date('2026-12-31T02:00:00.000Z'),
        },
      });
    }, { uid: user.localId, remoteId, uniqueId });

    const stale = await pageB.evaluate(async ({ uid, remoteId, uniqueId }) => {
      const [{ default: database, vehiclesTable, syncIdentityMapTable }, { IndexedDBVehicleProvider }] =
        await Promise.all([
          import(/* @vite-ignore */ '/src/services/localDb.ts'),
          import(/* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'),
        ]);
      await database.open();
      const now = new Date('2026-12-31T02:00:00.000Z');
      const localId = await vehiclesTable.add({
        userId: uid,
        nickname: `Baseline ${uniqueId}`,
        model: 'Toyota Camry',
        year: 2024,
        syncRevision: 1,
        lifecycle: 'active',
        createdAt: now,
        updatedAt: now,
      });
      await syncIdentityMapTable.add({
        userId: uid,
        entityType: 'vehicle',
        localId: String(localId),
        remoteId,
        remoteRevision: 1,
        remoteDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
      await new IndexedDBVehicleProvider(uid).updateVehicle(String(localId), {
        nickname: `Device B stale intent ${uniqueId}`,
      });
      const operation = await database.table('syncOutbox').where('userId').equals(uid)
        .filter((entry: { entityType: string; localId: string }) =>
          entry.entityType === 'vehicle' && entry.localId === String(localId),
        ).first();
      if (!operation) throw new Error('Expected a durable Vehicle update intent.');
      return { localId, operation };
    }, { uid: user.localId, remoteId, uniqueId });

    const firstWinner = await pageA.evaluate(async ({ uid, remoteId, uniqueId }) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      return deliverVehicleMutation(db, {
        operationId: `device-a-first-winner-${uniqueId}`,
        userId: uid,
        entityType: 'vehicle',
        remoteId,
        operationType: 'update',
        baseRevision: 1,
        payload: { userId: uid, nickname: `Device A winner ${uniqueId}` },
      });
    }, { uid: user.localId, remoteId, uniqueId });
    expect(firstWinner).toMatchObject({ status: 'acknowledged', revision: 2 });

    const blocked = await pageB.evaluate(async (uid) => {
      const { processVehicleSyncOutbox } = await import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts');
      return processVehicleSyncOutbox(uid);
    }, user.localId);
    expect(blocked).toMatchObject({ claimed: 1, completed: 0, blocked: 1 });

    const review = await pageB.evaluate(async ({ uid, operationId }) => {
      const [{ prepareVehicleConflictRebase }, { getAuthSessionGeneration }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/vehicleConflictRebase.ts'),
        import(/* @vite-ignore */ '/src/services/authSession.ts'),
      ]);
      return prepareVehicleConflictRebase({
        userId: uid,
        operationId,
        expectedSessionGeneration: getAuthSessionGeneration(),
      });
    }, { uid: user.localId, operationId: stale.operation.operationId });
    expect(review.revision).toBe(2);

    const secondWinner = await pageA.evaluate(async ({ uid, remoteId, uniqueId }) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      return deliverVehicleMutation(db, {
        operationId: `device-a-second-winner-${uniqueId}`,
        userId: uid,
        entityType: 'vehicle',
        remoteId,
        operationType: 'update',
        baseRevision: 2,
        payload: { userId: uid, nickname: `Device A newer winner ${uniqueId}` },
      });
    }, { uid: user.localId, remoteId, uniqueId });
    expect(secondWinner).toMatchObject({ status: 'acknowledged', revision: 3 });

    const newOperationId = `device-b-rebased-${uniqueId}`;
    const confirmedPayload = {
      userId: user.localId,
      nickname: `Device B confirmed after revision 3 ${uniqueId}`,
      updatedAt: new Date('2026-12-31T02:30:00.000Z'),
    };

    const staleCommit = await pageB.evaluate(async ({ uid, operationId, newOperationId, payload, reviewedRevision, blockedBaseRevision }) => {
      const [{ commitVehicleConflictRebase }, { getAuthSessionGeneration }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/vehicleConflictRebase.ts'),
        import(/* @vite-ignore */ '/src/services/authSession.ts'),
      ]);
      try {
        await commitVehicleConflictRebase({
          userId: uid,
          operationId,
          newOperationId,
          newPayload: payload,
          reviewedRevision,
          expectedBlockedBaseRevision: blockedBaseRevision,
          expectedSessionGeneration: getAuthSessionGeneration(),
        });
        return { rejected: false, message: '' };
      } catch (error) {
        return { rejected: true, message: error instanceof Error ? error.message : String(error) };
      }
    }, {
      uid: user.localId,
      operationId: stale.operation.operationId,
      newOperationId,
      payload: confirmedPayload,
      reviewedRevision: review.revision,
      blockedBaseRevision: review.blockedBaseRevision,
    });
    expect(staleCommit).toMatchObject({ rejected: true });
    expect(staleCommit.message).toContain('changed after review');

    const afterRejectedCommit = await pageB.evaluate(async ({ localId, operationId, newOperationId }) => {
      const { vehiclesTable, syncOutboxTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const [vehicle, oldOperation, replacement] = await Promise.all([
        vehiclesTable.get(localId),
        syncOutboxTable.where('operationId').equals(operationId).first(),
        syncOutboxTable.where('operationId').equals(newOperationId).first(),
      ]);
      return { vehicle, oldOperation, replacement };
    }, {
      localId: stale.localId,
      operationId: stale.operation.operationId,
      newOperationId,
    });
    expect(afterRejectedCommit.vehicle).toMatchObject({
      nickname: `Device B stale intent ${uniqueId}`,
      syncRevision: 1,
    });
    expect(afterRejectedCommit.oldOperation).toMatchObject({ status: 'blocked', baseRevision: 1 });
    expect(afterRejectedCommit.replacement).toBeUndefined();

    const freshReview = await pageB.evaluate(async ({ uid, operationId }) => {
      const [{ prepareVehicleConflictRebase }, { getAuthSessionGeneration }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/vehicleConflictRebase.ts'),
        import(/* @vite-ignore */ '/src/services/authSession.ts'),
      ]);
      return prepareVehicleConflictRebase({
        userId: uid,
        operationId,
        expectedSessionGeneration: getAuthSessionGeneration(),
      });
    }, { uid: user.localId, operationId: stale.operation.operationId });
    expect(freshReview.revision).toBe(3);
    expect(freshReview.snapshot.nickname).toBe(`Device A newer winner ${uniqueId}`);

    const rebased = await pageB.evaluate(async ({ uid, operationId, newOperationId, payload, reviewedRevision, blockedBaseRevision }) => {
      const [{ commitVehicleConflictRebase }, { getAuthSessionGeneration }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/vehicleConflictRebase.ts'),
        import(/* @vite-ignore */ '/src/services/authSession.ts'),
      ]);
      return commitVehicleConflictRebase({
        userId: uid,
        operationId,
        newOperationId,
        newPayload: payload,
        reviewedRevision,
        expectedBlockedBaseRevision: blockedBaseRevision,
        expectedSessionGeneration: getAuthSessionGeneration(),
      });
    }, {
      uid: user.localId,
      operationId: stale.operation.operationId,
      newOperationId,
      payload: confirmedPayload,
      reviewedRevision: freshReview.revision,
      blockedBaseRevision: freshReview.blockedBaseRevision,
    });
    expect(rebased).toMatchObject({
      status: 'rebased',
      remoteRevision: 3,
      operation: { operationId: newOperationId, baseRevision: 3, status: 'pending' },
    });

    const replay = await pageB.evaluate(async (uid) => {
      const { processVehicleSyncOutbox } = await import(/* @vite-ignore */ '/src/services/syncOutboxWorker.ts');
      return processVehicleSyncOutbox(uid);
    }, user.localId);
    expect(replay).toMatchObject({ claimed: 1, completed: 1, blocked: 0 });

    const localState = await pageB.evaluate(async ({ uid, localId, operationId, newOperationId }) => {
      const { vehiclesTable, syncOutboxTable, syncIdentityMapTable } =
        await import(/* @vite-ignore */ '/src/services/localDb.ts');
      const [vehicle, previous, replacement, identity] = await Promise.all([
        vehiclesTable.get(localId),
        syncOutboxTable.where('operationId').equals(operationId).first(),
        syncOutboxTable.where('operationId').equals(newOperationId).first(),
        syncIdentityMapTable.where('[userId+entityType+localId]')
          .equals([uid, 'vehicle', String(localId)]).first(),
      ]);
      return { vehicle, previous, replacement, identity };
    }, { uid: user.localId, localId: stale.localId, operationId: stale.operation.operationId, newOperationId });

    expect(localState.previous).toMatchObject({
      status: 'superseded',
      resolution: 'rebase',
      supersededByOperationId: newOperationId,
      baseRevision: 1,
      payload: stale.operation.payload,
    });
    expect(localState.replacement).toMatchObject({
      operationId: newOperationId,
      status: 'acknowledged',
      baseRevision: 3,
    });

    const remote = await pageA.evaluate(async (remoteId) => {
      const [{ db }, { doc, getDoc }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
      ]);
      const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
      const data = snapshot.data();
      return { revision: data?.revision, nickname: data?.nickname, lastMutationOperationId: data?.lastMutationOperationId };
    }, remoteId);
    expect(remote).toEqual({
      revision: 4,
      nickname: confirmedPayload.nickname,
      lastMutationOperationId: newOperationId,
    });
    // The production worker ACK persists the adapter's authoritative revision
    // to both the identity watermark and local Vehicle syncRevision. The Rebase
    // starts at revision 3; replay commits revision 4 and ACK advances both locally.
    expect(localState.identity).toMatchObject({ remoteRevision: 4, remoteDeleted: false });
    expect(localState.vehicle).toMatchObject({ nickname: confirmedPayload.nickname, syncRevision: 4 });
  } finally {
    await Promise.all([deviceA.close(), deviceB.close()]);
  }
});
