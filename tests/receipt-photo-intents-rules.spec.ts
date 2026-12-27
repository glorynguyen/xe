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
  const completeJobId = 'complete-' + suffix + '_photo-1_upload';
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
          fields: intentFields(owner.localId, recordId, jobId, operationId),
        } },
        { update: {
          name: 'projects/' + PROJECT_ID + '/databases/(default)/documents/receiptPhotoJobs/' + completeJobId,
          fields: intentFields(owner.localId, recordId, completeJobId, operationId),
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

  const claimToken = 'claim-token-' + suffix;
  const leaseExpiresAt = new Date(Date.now() + 60_000).toISOString();
  const claimUrl = new URL(documentUrl('receiptPhotoJobs', jobId));
  for (const field of ['status', 'attemptCount', 'claimToken', 'leaseExpiresAt']) {
    claimUrl.searchParams.append('updateMask.fieldPaths', field);
  }
  const claim = await request.patch(claimUrl.toString(), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
    data: { fields: {
      status: { stringValue: 'inFlight' },
      attemptCount: { integerValue: '1' },
      claimToken: { stringValue: claimToken },
      leaseExpiresAt: { timestampValue: leaseExpiresAt },
    } },
  });
  expect(claim.ok(), await claim.text()).toBe(true);

  const concurrentClaim = await request.patch(claimUrl.toString(), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
    data: { fields: {
      status: { stringValue: 'inFlight' },
      attemptCount: { integerValue: '2' },
      claimToken: { stringValue: 'another-claim-token-' + suffix },
      leaseExpiresAt: { timestampValue: new Date(Date.now() + 60_000).toISOString() },
    } },
  });
  expect(concurrentClaim.status()).toBe(403);

  const completeJobName =
    'projects/' + PROJECT_ID + '/databases/(default)/documents/receiptPhotoJobs/' + completeJobId;
  const shortLeaseUrl = new URL(documentUrl('receiptPhotoJobs', completeJobId));
  for (const field of ['status', 'attemptCount', 'claimToken', 'leaseExpiresAt']) {
    shortLeaseUrl.searchParams.append('updateMask.fieldPaths', field);
  }
  const shortLease = await request.patch(shortLeaseUrl.toString(), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
    data: { fields: {
      status: { stringValue: 'inFlight' },
      attemptCount: { integerValue: '1' },
      claimToken: { stringValue: 'short-lease-token-' + suffix },
      leaseExpiresAt: { timestampValue: new Date(Date.now() + 1500).toISOString() },
    } },
  });
  expect(shortLease.ok(), await shortLease.text()).toBe(true);

  await new Promise((resolve) => setTimeout(resolve, 1600));

  const reclaimToken = 'reclaim-token-' + suffix;
  const reclaimUrl = new URL(documentUrl('receiptPhotoJobs', completeJobId));
  for (const field of ['attemptCount', 'claimToken', 'leaseExpiresAt']) {
    reclaimUrl.searchParams.append('updateMask.fieldPaths', field);
  }
  const reclaim = await request.patch(reclaimUrl.toString(), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
    data: { fields: {
      attemptCount: { integerValue: '2' },
      claimToken: { stringValue: reclaimToken },
      leaseExpiresAt: { timestampValue: new Date(Date.now() + 60_000).toISOString() },
    } },
  });
  expect(reclaim.ok(), await reclaim.text()).toBe(true);

  const rotatedCompleteUrl = new URL(documentUrl('receiptPhotoJobs', completeJobId));
  for (const field of ['status', 'claimToken']) {
    rotatedCompleteUrl.searchParams.append('updateMask.fieldPaths', field);
  }
  const rotatedComplete = await request.patch(rotatedCompleteUrl.toString(), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
    data: { fields: {
      status: { stringValue: 'completed' },
      claimToken: { stringValue: 'rotated-token-' + suffix },
    } },
  });
  expect(rotatedComplete.status()).toBe(403);

  const completeCommit = await request.post(
    FIRESTORE + '/v1/projects/' + PROJECT_ID + '/databases/(default)/documents:commit',
    {
      headers: { Authorization: 'Bearer ' + owner.idToken },
      data: { writes: [ {
        update: { name: completeJobName, fields: { status: { stringValue: 'completed' } } },
        updateMask: { fieldPaths: ['status', 'completedAt', 'leaseExpiresAt'] },
        updateTransforms: [ { fieldPath: 'completedAt', setToServerValue: 'REQUEST_TIME' } ],
      } ] },
    },
  );
  expect(completeCommit.ok(), await completeCommit.text()).toBe(true);

  const completedDoc = await request.get(documentUrl('receiptPhotoJobs', completeJobId), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
  });
  expect(completedDoc.ok(), await completedDoc.text()).toBe(true);
  const completedFields = (await completedDoc.json()).fields;
  expect(completedFields.status.stringValue).toBe('completed');
  expect(completedFields.claimToken.stringValue).toBe(reclaimToken);
  expect(completedFields.leaseExpiresAt).toBeUndefined();

  const terminalComplete = await request.patch(
    documentUrl('receiptPhotoJobs', completeJobId) + '?updateMask.fieldPaths=status',
    {
      headers: { Authorization: 'Bearer ' + owner.idToken },
      data: { fields: { status: { stringValue: 'completed' } } },
    },
  );
  expect(terminalComplete.status()).toBe(403);

  const retryUrl = new URL(documentUrl('receiptPhotoJobs', jobId));
  for (const field of ['status', 'lastError', 'nextAttemptAt', 'claimToken', 'leaseExpiresAt']) {
    retryUrl.searchParams.append('updateMask.fieldPaths', field);
  }
  const retry = await request.patch(retryUrl.toString(), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
    data: { fields: {
      status: { stringValue: 'pending' },
      claimToken: { stringValue: claimToken },
      lastError: { stringValue: 'temporary network failure' },
      nextAttemptAt: { timestampValue: new Date(Date.now() + 60_000).toISOString() },
    } },
  });
  expect(retry.ok(), await retry.text()).toBe(true);

  const foreignUpdate = await request.patch(documentUrl('receiptPhotoJobs', jobId) + '?updateMask.fieldPaths=status', {
    headers: { Authorization: 'Bearer ' + other.idToken },
    data: { fields: { status: { stringValue: 'completed' } } },
  });
  expect(foreignUpdate.status()).toBe(403);

  const remove = await request.delete(documentUrl('receiptPhotoJobs', jobId), {
    headers: { Authorization: 'Bearer ' + owner.idToken },
  });
  expect(remove.status()).toBe(403);
});
