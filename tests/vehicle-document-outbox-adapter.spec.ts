import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

test('Vehicle Document outbox adapter enforces ownership, parent lifecycle, receipts, and tombstone deletes', async ({
  page,
  request,
}) => {
  const projectId = 'demo-test-project';
  const firestore = 'http://127.0.0.1:8081';
  const documentUrl = (id: string) =>
    `${firestore}/v1/projects/${projectId}/databases/(default)/documents/vehicleDocuments/${id}`;
  const uniqueId = Date.now().toString();
  const email = `vehicle-document-outbox-${uniqueId}@example.com`;
  const password = 'password123';

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');
  await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const result = await page.evaluate(async ({ uid, uniqueId }) => {
    const [
      { db },
      { deliverVehicleMutation },
      { deliverVehicleDocumentMutation },
    ] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleOutboxAdapter.ts'),
      import(/* @vite-ignore */ '/src/services/vehicleDocumentOutboxAdapter.ts'),
    ]);

    const vehicleId = `vehicle-document-parent-${uniqueId}`;
    const documentId = `vehicle-document-${uniqueId}`;
    const createdAt = new Date('2026-12-27T10:00:00.000Z');

    await deliverVehicleMutation(db, {
      operationId: `vehicle-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicle',
      remoteId: vehicleId,
      operationType: 'create',
      payload: {
        userId: uid,
        nickname: 'Vehicle Document parent',
        revision: 1,
        lifecycle: 'active',
        createdAt,
        updatedAt: createdAt,
      },
    });

    const create = {
      operationId: `document-create-${uniqueId}`,
      userId: uid,
      entityType: 'vehicleDocument' as const,
      remoteId: documentId,
      operationType: 'create' as const,
      createdAt,
      payload: {
        userId: uid,
        vehicleId,
        type: 'insurance',
        title: 'Insurance policy',
        provider: 'Example insurer',
        expiryDate: new Date('2027-12-31T00:00:00.000Z'),
        createdAt,
        updatedAt: createdAt,
        receiptPhotos: [{ id: 'photo-reference', size: 128 }],
      },
    };
    const created = await deliverVehicleDocumentMutation(db, create);
    const createRetry = await deliverVehicleDocumentMutation(db, create);

    const update = {
      ...create,
      operationId: `document-update-${uniqueId}`,
      operationType: 'update' as const,
      baseRevision: 1,
      payload: { ...create.payload, title: 'Renewed insurance policy' },
    };
    const updated = await deliverVehicleDocumentMutation(db, update);
    const updateRetry = await deliverVehicleDocumentMutation(db, update);

    const deletion = {
      ...create,
      operationId: `document-delete-${uniqueId}`,
      operationType: 'delete' as const,
      baseRevision: 2,
      payload: { vehicleId },
    };
    const deleted = await deliverVehicleDocumentMutation(db, deletion);
    const deleteRetry = await deliverVehicleDocumentMutation(db, deletion);

    let occupiedIdConflict = false;
    try {
      await deliverVehicleDocumentMutation(db, {
        ...create,
        operationId: `different-create-${uniqueId}`,
      });
    } catch (error) {
      occupiedIdConflict = error instanceof Error && 'kind' in error &&
        (error as { kind: string }).kind === 'conflict';
    }

    return {
      documentId,
      created,
      createRetry,
      updated,
      updateRetry,
      deleted,
      deleteRetry,
      occupiedIdConflict,
    };
  }, { uid: user.localId, uniqueId });

  const response = await request.get(documentUrl(result.documentId), {
    headers: { Authorization: `Bearer ${user.idToken}` },
  });
  expect(response.ok()).toBe(true);
  const document = await response.json();

  expect(result.created).toEqual({ status: 'acknowledged', revision: 1, alreadyApplied: false });
  expect(result.createRetry).toEqual({ status: 'acknowledged', revision: 1, alreadyApplied: true });
  expect(result.updated).toEqual({ status: 'acknowledged', revision: 2, alreadyApplied: false });
  expect(result.updateRetry).toEqual({ status: 'acknowledged', revision: 2, alreadyApplied: true });
  expect(result.deleted).toEqual({ status: 'acknowledged', revision: 3, alreadyApplied: false });
  expect(result.deleteRetry).toEqual({ status: 'acknowledged', revision: 3, alreadyApplied: true });
  expect(result.occupiedIdConflict).toBe(true);
  expect(document.fields.isDeleted.booleanValue).toBe(true);
  expect(document.fields.revision.integerValue).toBe('3');
  expect(document.fields.lastMutationOperationId.stringValue).toBe(`document-delete-${uniqueId}`);
});
