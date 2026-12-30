import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('independent devices reject a stale concurrent Vehicle mutation without overwriting the winner', async ({
  browser,
}) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-concurrent-${uniqueId}@example.com`;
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

    const remoteId = `vehicle-concurrent-${uniqueId}`;
    const create = await pageA.evaluate(async ({ uid, remoteId, uniqueId }) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      return deliverVehicleMutation(db, {
        operationId: `vehicle-create-${uniqueId}`,
        userId: uid,
        entityType: 'vehicle',
        remoteId,
        operationType: 'create',
        payload: {
          userId: uid,
          nickname: `Concurrent baseline ${uniqueId}`,
          revision: 1,
          lifecycle: 'active',
          createdAt: new Date('2026-12-30T10:00:00.000Z'),
          updatedAt: new Date('2026-12-30T10:00:00.000Z'),
        },
      });
    }, { uid: user.localId, remoteId, uniqueId });
    expect(create).toMatchObject({ status: 'acknowledged', revision: 1 });

    // Both devices independently observe revision 1 before either mutation is replayed.
    const observed = await Promise.all([
      pageA.evaluate(async (remoteId) => {
        const [{ db }, { doc, getDoc }] = await Promise.all([
          import(/* @vite-ignore */ '/src/services/firebase.ts'),
          import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
        ]);
        const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
        return snapshot.data()?.revision ?? null;
      }, remoteId),
      pageB.evaluate(async (remoteId) => {
        const [{ db }, { doc, getDoc }] = await Promise.all([
          import(/* @vite-ignore */ '/src/services/firebase.ts'),
          import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
        ]);
        const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
        return snapshot.data()?.revision ?? null;
      }, remoteId),
    ]);
    expect(observed).toEqual([1, 1]);

    const operationA = {
      operationId: `vehicle-update-device-a-${uniqueId}`,
      userId: user.localId,
      entityType: 'vehicle' as const,
      remoteId,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { userId: user.localId, nickname: `Device A wins ${uniqueId}`, updatedAt: new Date('2026-12-30T10:01:00.000Z') },
    };
    const operationB = {
      operationId: `vehicle-update-device-b-${uniqueId}`,
      userId: user.localId,
      entityType: 'vehicle' as const,
      remoteId,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { userId: user.localId, nickname: `Device B stale intent ${uniqueId}`, updatedAt: new Date('2026-12-30T10:02:00.000Z') },
    };

    const winner = await pageA.evaluate(async (operation) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      return deliverVehicleMutation(db, operation);
    }, operationA);
    expect(winner).toMatchObject({ status: 'acknowledged', revision: 2, alreadyApplied: false });

    const loser = await pageB.evaluate(async (operation) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      try {
        return { acknowledgement: await deliverVehicleMutation(db, operation), error: null };
      } catch (error) {
        return {
          acknowledgement: null,
          error: error instanceof Error
            ? { name: error.name, expectedRevision: 'expectedRevision' in error ? Number(error.expectedRevision) : null, actualRevision: 'actualRevision' in error ? Number(error.actualRevision) : null }
            : { name: 'UnknownError' },
        };
      }
    }, operationB);

    // Retrying the same losing intent must remain a conflict, not become an implicit overwrite.
    const retryLoser = await pageB.evaluate(async (operation) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      try {
        return { acknowledgement: await deliverVehicleMutation(db, operation), error: null };
      } catch (error) {
        return { acknowledgement: null, error: error instanceof Error ? error.name : 'UnknownError' };
      }
    }, operationB);

    const finalRemote = await pageA.evaluate(async (remoteId) => {
      const [{ db }, { doc, getDoc }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
      ]);
      const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
      const data = snapshot.data();
      return { revision: data?.revision, nickname: data?.nickname, lastMutationOperationId: data?.lastMutationOperationId };
    }, remoteId);

    expect(loser).toEqual({
      acknowledgement: null,
      error: { name: 'VehicleRevisionConflictError', expectedRevision: 1, actualRevision: 2 },
    });
    expect(retryLoser).toEqual({ acknowledgement: null, error: 'VehicleRevisionConflictError' });
    expect(operationB.baseRevision).toBe(1);
    expect(operationB.payload.nickname).toBe(`Device B stale intent ${uniqueId}`);
    expect(finalRemote).toEqual({
      revision: 2,
      nickname: operationA.payload.nickname,
      lastMutationOperationId: operationA.operationId,
    });
  } finally {
    await Promise.all([deviceA.close(), deviceB.close()]);
  }
});
