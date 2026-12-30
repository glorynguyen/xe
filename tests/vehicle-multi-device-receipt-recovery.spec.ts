import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

test('independent devices can recover an already-committed Vehicle mutation after a later mutation replaces the latest receipt', async ({
  browser,
}) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-receipt-race-${uniqueId}@example.com`;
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

    const remoteId = `vehicle-receipt-race-${uniqueId}`;
    const operationA = {
      operationId: `vehicle-update-device-a-${uniqueId}`,
      userId: user.localId,
      entityType: 'vehicle' as const,
      remoteId,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: {
        userId: user.localId,
        nickname: `Device A revision 2 ${uniqueId}`,
        updatedAt: new Date('2026-12-30T10:00:00.000Z'),
      },
    };
    const operationB = {
      operationId: `vehicle-update-device-b-${uniqueId}`,
      userId: user.localId,
      entityType: 'vehicle' as const,
      remoteId,
      operationType: 'update' as const,
      baseRevision: 2,
      payload: {
        userId: user.localId,
        nickname: `Device B revision 3 ${uniqueId}`,
        updatedAt: new Date('2026-12-30T10:01:00.000Z'),
      },
    };

    const createResult = await pageA.evaluate(async ({ uid, remoteId, uniqueId }) => {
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
          nickname: `Receipt race baseline ${uniqueId}`,
          revision: 1,
          lifecycle: 'active',
          createdAt: new Date('2026-12-30T09:59:00.000Z'),
          updatedAt: new Date('2026-12-30T09:59:00.000Z'),
        },
      });
    }, { uid: user.localId, remoteId, uniqueId });
    expect(createResult).toMatchObject({ status: 'acknowledged', revision: 1 });

    // Device A commits revision 2. Its acknowledgement is deliberately not
    // persisted by this test, modelling a lost response/local ACK failure.
    const firstAResult = await pageA.evaluate(async (operation) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      return deliverVehicleMutation(db, operation);
    }, operationA);
    expect(firstAResult).toMatchObject({
      status: 'acknowledged',
      revision: 2,
      alreadyApplied: false,
    });

    // Device B has observed revision 2 and legitimately commits revision 3.
    const resultB = await pageB.evaluate(async (operation) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      return deliverVehicleMutation(db, operation);
    }, operationB);
    expect(resultB).toMatchObject({
      status: 'acknowledged',
      revision: 3,
      alreadyApplied: false,
    });

    const operationC = {
      operationId: 'vehicle-update-device-c-' + uniqueId,
      userId: user.localId,
      entityType: 'vehicle' as const,
      remoteId,
      operationType: 'update' as const,
      baseRevision: 3,
      payload: { userId: user.localId, nickname: 'Device C revision 4 ' + uniqueId, updatedAt: new Date('2026-12-30T10:02:00.000Z') },
    };
    const resultC = await pageB.evaluate(async (operation) => {
      const [{ db }, { deliverVehicleMutation }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      ]);
      return deliverVehicleMutation(db, operation);
    }, operationC);
    expect(resultC).toMatchObject({ status: 'acknowledged', revision: 4, alreadyApplied: false });

    // Device A recovers its original receipt after two later device mutations.
    const retryA = await pageA.evaluate(async (operation) => {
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
            ? { name: error.name, message: error.message }
            : { name: 'UnknownError', message: String(error) },
        };
      }
    }, operationA);

    const finalRemote = await pageB.evaluate(async ({ remoteId }) => {
      const [{ db }, { doc, getDoc }] = await Promise.all([
        import(/* @vite-ignore */ '/src/services/firebase.ts'),
        import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts'),
      ]);
      const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
      const data = snapshot.data();
      return {
        exists: snapshot.exists(),
        nickname: data?.nickname,
        revision: data?.revision,
        lastMutationOperationId: data?.lastMutationOperationId,
        lastMutationRevision: data?.lastMutationRevision,
      };
    }, { remoteId });

    expect(retryA).toEqual({
      acknowledgement: {
        status: 'acknowledged',
        revision: 2,
        alreadyApplied: true,
      },
      error: null,
    });
    expect(finalRemote).toEqual({
      exists: true,
      nickname: operationC.payload.nickname,
      revision: 4,
      lastMutationOperationId: operationC.operationId,
      lastMutationRevision: 4,
    });
  } finally {
    await Promise.all([deviceA.close(), deviceB.close()]);
  }
});
