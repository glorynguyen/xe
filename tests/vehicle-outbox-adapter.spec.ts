import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Vehicle outbox create/update retries are idempotent under Firestore Rules', async ({ page }) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-outbox-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [{ db }, { deliverVehicleMutation }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
    ]);
    const remoteId = `vehicle-outbox-${uniqueId}`;
    const createdAt = new Date('2026-12-26T12:00:00.000Z');
    const createOperation = {
      operationId: `vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle' as const,
      remoteId,
      operationType: 'create' as const,
      payload: {
        userId: uid,
        nickname: 'Outbox Vehicle',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    };

    const created = await deliverVehicleMutation(db, createOperation);
    const retriedCreate = await deliverVehicleMutation(db, createOperation);

    const updateOperation = {
      operationId: `vehicle-update-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle' as const,
      remoteId,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: {
        userId: uid,
        nickname: 'Updated Outbox Vehicle',
        updatedAt: new Date('2026-12-26T12:01:00.000Z'),
      },
    };
    const updated = await deliverVehicleMutation(db, updateOperation);
    // A normal online client update may occur after the outbox write but before
    // its local acknowledgement is persisted. The outbox receipt must still prove
    // that its own revision was committed.
    const { deleteDoc, doc, getDoc, setDoc, updateDoc } = await import(/* @vite-ignore */ '/tests/fixtures/firebase-firestore-browser.ts');
    await updateDoc(doc(db, 'vehicles', remoteId), {
      nickname: 'Later online update',
      revision: 3,
    });
    const retriedUpdate = await deliverVehicleMutation(db, updateOperation);
    let changedPayloadRetryDenied = false;
    try {
      await deliverVehicleMutation(db, { ...updateOperation, payload: { ...updateOperation.payload, nickname: 'Different immutable intent' } });
    } catch (error) {
      changedPayloadRetryDenied = error instanceof Error && error.name === 'VehicleOutboxOperationError' && error.message.includes('different immutable intent');
    }
    const receiptRef = doc(db, 'vehicles', remoteId, 'mutationReceipts', updateOperation.operationId);
    const receiptSnapshot = await getDoc(receiptRef), receipt = receiptSnapshot.data();
    let receiptUpdateDenied = false;
    try { await updateDoc(receiptRef, { payloadFingerprint: '0'.repeat(64) }); } catch { receiptUpdateDenied = true; }
    let receiptDeleteDenied = false;
    try { await deleteDoc(receiptRef); } catch { receiptDeleteDenied = true; }
    let orphanReceiptDenied = false;
    try {
      await setDoc(doc(db, 'vehicles', remoteId, 'mutationReceipts', 'orphan-' + uniqueId), {
        userId: uid, operationId: 'orphan-' + uniqueId, operationType: 'update', baseRevision: 3, revision: 4, payloadFingerprint: '0'.repeat(64),
      });
    } catch { orphanReceiptDenied = true; }

    let staleConflict: { name: string; expectedRevision?: number; actualRevision?: number } | null = null;
    try {
      await deliverVehicleMutation(db, {
        ...updateOperation,
        operationId: `vehicle-stale-update-${uniqueId}`,
        baseRevision: 1,
        payload: { ...updateOperation.payload, nickname: 'Must not overwrite' },
      });
    } catch (error) {
      staleConflict = error instanceof Error
        ? {
            name: error.name,
            expectedRevision: 'expectedRevision' in error ? Number(error.expectedRevision) : undefined,
            actualRevision: 'actualRevision' in error ? Number(error.actualRevision) : undefined,
          }
        : null;
    }

    let createReceiptMutationDenied = false;
    try {
      await updateDoc(doc(db, 'vehicles', remoteId), {
        createOperationId: 'tampered-create-receipt',
        revision: 4,
      });
    } catch {
      createReceiptMutationDenied = true;
    }
    let malformedMutationReceiptDenied = false;
    try {
      await updateDoc(doc(db, 'vehicles', remoteId), {
        lastMutationOperationId: 'malformed-receipt',
        lastMutationRevision: 99,
        revision: 4,
      });
    } catch {
      malformedMutationReceiptDenied = true;
    }

    const snapshot = await getDoc(doc(db, 'vehicles', remoteId));
    const remote = snapshot.data();
    return {
      createReceiptMutationDenied,
      malformedMutationReceiptDenied,
      changedPayloadRetryDenied,
      receipt: receipt ? { userId: receipt.userId, operationId: receipt.operationId, operationType: receipt.operationType, baseRevision: receipt.baseRevision, revision: receipt.revision, fingerprintLength: receipt.payloadFingerprint?.length } : null,
      receiptUpdateDenied,
      receiptDeleteDenied,
      orphanReceiptDenied,
      created,
      retriedCreate,
      updated,
      retriedUpdate,
      staleConflict,
      remote: {
        nickname: remote?.nickname,
        revision: remote?.revision,
        createOperationId: remote?.createOperationId,
        lastMutationOperationId: remote?.lastMutationOperationId,
        lastMutationRevision: remote?.lastMutationRevision,
      },
    };
  }, { uid: user.localId, uniqueId });

  expect(result.createReceiptMutationDenied).toBe(true);
  expect(result.malformedMutationReceiptDenied).toBe(true);
  expect(result.changedPayloadRetryDenied).toBe(true);
  expect(result.receipt).toEqual({ userId: expect.any(String), operationId: 'vehicle-update-' + uniqueId, operationType: 'update', baseRevision: 1, revision: 2, fingerprintLength: 64 });
  expect(result.receiptUpdateDenied).toBe(true);
  expect(result.receiptDeleteDenied).toBe(true);
  expect(result.orphanReceiptDenied).toBe(true);
  expect(result.created).toEqual({
    status: 'acknowledged',
    revision: 1,
    alreadyApplied: false,
  });
  expect(result.retriedCreate).toEqual({
    status: 'acknowledged',
    revision: 1,
    alreadyApplied: true,
  });
  expect(result.updated).toEqual({
    status: 'acknowledged',
    revision: 2,
    alreadyApplied: false,
  });
  expect(result.retriedUpdate).toEqual({
    status: 'acknowledged',
    revision: 2,
    alreadyApplied: true,
  });
  expect(result.staleConflict).toEqual({
    name: 'VehicleRevisionConflictError',
    expectedRevision: 1,
    actualRevision: 3,
  });
  expect(result.remote).toEqual({
    nickname: 'Later online update',
    revision: 3,
    createOperationId: `vehicle-create-${uniqueId}`,
    lastMutationOperationId: `vehicle-update-${uniqueId}`,
    lastMutationRevision: 2,
  });
});
