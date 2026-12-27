import { expect, test, type APIRequestContext } from '@playwright/test';
import { createTestUser } from './utils/auth';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const documentUrl = (collection: string, id: string) =>
  FIRESTORE + '/v1/projects/' + PROJECT_ID + '/databases/(default)/documents/' + collection + '/' + id;

async function seedVehicle(request: APIRequestContext, vehicleId: string, userId: string) {
  const response = await request.patch(documentUrl('vehicles', vehicleId), {
    headers: { Authorization: 'Bearer owner' },
    data: { fields: {
      userId: { stringValue: userId },
      revision: { integerValue: '1' },
      lifecycle: { stringValue: 'active' },
    } },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

function recordFields(userId: string, vehicleId: string, operationId: string) {
  return {
    userId: { stringValue: userId },
    vehicleId: { stringValue: vehicleId },
    reminderTypeId: { stringValue: 'oil-change' },
    date: { timestampValue: '2026-12-27T00:00:00.000Z' },
    odometer: { integerValue: '50000' },
    receiptPhotos: { arrayValue: { values: [{ mapValue: { fields: {
      id: { stringValue: 'photo-1' },
      size: { integerValue: '1200' },
    } } }] } },
    revision: { integerValue: '1' },
    isDeleted: { booleanValue: false },
    createOperationId: { stringValue: operationId },
    lastMutationOperationId: { stringValue: operationId },
    lastMutationRevision: { integerValue: '1' },
  };
}

function intentFields(userId: string, recordId: string, jobId: string, operationId: string) {
  return {
    jobId: { stringValue: jobId },
    userId: { stringValue: userId },
    maintenanceRecordId: { stringValue: recordId },
    photoId: { stringValue: 'photo-1' },
    action: { stringValue: 'upload' },
    status: { stringValue: 'pending' },
    attemptCount: { integerValue: '0' },
    operationId: { stringValue: operationId },
    recordRevision: { integerValue: '1' },
    createdAt: { timestampValue: '2026-12-27T00:00:00.000Z' },
  };
}

test('receipt photo intent must be committed atomically with its owner Maintenance Record', async ({ request }) => {
  const suffix = Date.now();
  const owner = await createTestUser('receipt-intent-owner-' + suffix + '@example.com', 'password123');
  const other = await createTestUser('receipt-intent-other-' + suffix + '@example.com', 'password123');
  if (!owner || !other) throw new Error('Auth Emulator must create test accounts');

  const vehicleId = 'receipt-intent-vehicle-' + suffix;
  const recordId = 'receipt-intent-record-' + suffix;
  const operationId = 'create-operation-' + suffix;
  const jobId = operationId + '_photo-1_upload';
  await seedVehicle(request, vehicleId, owner.localId);

  const orphan = await request.patch(documentUrl('receiptPhotoJobs', jobId), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
    data: { fields: intentFields(owner.localId, recordId, jobId, operationId) },
  });
  expect(orphan.status()).toBe(403);

  const commit = await request.post(
    FIRESTORE + '/v1/projects/' + PROJECT_ID + '/databases/(default)/documents:commit',
    {
      headers: { Authorization: 'Bearer ' + owner.idToken },
      data: { writes: [
        { update: {
          name: 'projects/' + PROJECT_ID + '/databases/(default)/documents/maintenanceRecords/' + recordId,
          fields: recordFields(owner.localId, vehicleId, operationId),
        } },
        { update: {
          name: 'projects/' + PROJECT_ID + '/databases/(default)/documents/receiptPhotoJobs/' + jobId,
          fields: intentFields(owner.localId, recordId, jobId),
        } },
      ] },
    },
  );
  expect(commit.ok(), await commit.text()).toBe(true);

  const foreignJobId = 'foreign-' + suffix + '_photo-1_upload';
  const foreignJob = await request.patch(documentUrl('receiptPhotoJobs', foreignJobId), {
    headers: { Authorization: 'Bearer ' + other.idToken },
    data: { fields: intentFields(other.localId, recordId, foreignJobId, operationId) },
  });
  expect(foreignJob.status()).toBe(403);

  const mismatchedReceipt = await request.patch(documentUrl('receiptPhotoJobs', 'wrong-' + suffix + '_photo-1_upload'), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
    data: { fields: intentFields(owner.localId, recordId, 'wrong-' + suffix + '_photo-1_upload', 'not-the-record-operation') },
  });
  expect(mismatchedReceipt.status()).toBe(403);
  const rewrite = await request.patch(
    documentUrl('receiptPhotoJobs', jobId) + '?updateMask.fieldPaths=status',
    {
      headers: { Authorization: 'Bearer ' + owner.idToken },
      data: { fields: { status: { stringValue: 'completed' } } },
    },
  );
  expect(rewrite.status()).toBe(403);

  const remove = await request.delete(documentUrl('receiptPhotoJobs', jobId), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
  });
  expect(remove.status()).toBe(403);
});
