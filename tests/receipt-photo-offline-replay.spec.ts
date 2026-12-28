import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { readIndexedDB } from './utils/db';
import { ensureOnDashboard } from './fixtures';

const DB_NAME = 'OilReminderDB';
const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';

function documentUrl(collection: string, id: string): string {
  return `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;
}

async function readCloudDocument(
  request: APIRequestContext,
  idToken: string,
  collection: string,
  id: string,
) {
  const response = await request.get(documentUrl(collection, id), {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!response.ok()) return null;
  return response.json() as Promise<{
    fields?: Record<string, {
      stringValue?: string;
      integerValue?: string;
      arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, { stringValue?: string }> } }> };
    }>;
  }>;
}

async function openAuthenticatedDashboard(page: Page, email: string, password: string, uid: string) {
  await page.addInitScript((userId: string) => {
    window.localStorage.setItem('installPromptDismissed', 'permanent');
    window.localStorage.setItem(`migration_completed_${userId}`, 'true');
  }, uid);
  const signedIn = await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);
  return signedIn;
}

test('offline Maintenance Record receipt photos upload and delete through the App-owned replay runtime', async ({
  page,
  context,
  request,
  browser,
}) => {
  const uniqueId = Date.now().toString();
  const email = `receipt-photo-offline-${uniqueId}@example.com`;
  const password = 'password123';

  await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the receipt-photo test account');
  const signedIn = await openAuthenticatedDashboard(page, email, password, user.localId);

  await context.setOffline(true);
  await page.waitForFunction(() => navigator.onLine === false);

  const local = await page.evaluate(async ({ uid, uniqueId }) => {
    const { IndexedDBVehicleProvider } = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBVehicleProvider.ts'
    );
    const { IndexedDBMaintenanceRecordProvider } = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBMaintenanceRecordProvider.ts'
    );
    const { savePhotoLocal } = await import(/* @vite-ignore */ '/src/services/photoService.ts');
    const { maintenanceRecordsTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');

    const vehicleProvider = new IndexedDBVehicleProvider(uid);
    await vehicleProvider.addVehicle({ nickname: `Receipt Photo Vehicle ${uniqueId}` });
    const vehicles = await (await import(/* @vite-ignore */ '/src/services/localDb.ts')).vehiclesTable.toArray();
    const vehicle = vehicles.find((item: { userId?: string; nickname?: string; id?: number }) =>
      item.userId === uid && item.nickname === `Receipt Photo Vehicle ${uniqueId}`,
    );
    if (!vehicle?.id) throw new Error('Offline Vehicle was not persisted');

    const photo = await savePhotoLocal(new Blob([new Uint8Array([1, 2, 3, 4, 5, 6])], {
      type: 'image/webp',
    }));
    const provider = new IndexedDBMaintenanceRecordProvider(uid);
    await provider.addMaintenanceRecord({
      vehicleId: String(vehicle.id),
      reminderTypeId: 'oil-change',
      date: new Date('2026-12-27T00:00:00.000Z'),
      odometer: 52000,
      notes: 'Offline receipt photo replay',
      receiptPhotos: [photo],
    });

    const records = await maintenanceRecordsTable.toArray();
    const record = records.find((item: { userId?: string; notes?: string; id?: number }) =>
      item.userId === uid && item.notes === 'Offline receipt photo replay',
    );
    if (!record?.id) throw new Error('Offline Maintenance Record was not persisted');

    const { receiptPhotoJobsTable, syncOutboxTable } = await import(
      /* @vite-ignore */ '/src/services/localDb.ts'
    );
    const jobs = await receiptPhotoJobsTable.where('userId').equals(uid).toArray();
    const outbox = await syncOutboxTable.where('userId').equals(uid).toArray();
    const uploadJob = jobs.find((job: { photoId: string; action: string }) =>
      job.photoId === photo.id && job.action === 'upload',
    );
    const recordOperation = outbox.find((entry: { entityType: string; localId: string; operationType: string }) =>
      entry.entityType === 'maintenanceRecord' &&
      entry.localId === String(record.id) &&
      entry.operationType === 'create',
    );
    if (!uploadJob || !recordOperation) throw new Error('Photo job or Maintenance Record outbox intent is missing');

    return {
      localVehicleId: vehicle.id,
      localRecordId: record.id,
      photoId: photo.id,
      uploadJobId: uploadJob.jobId,
      recordOperationId: recordOperation.operationId,
    };
  }, { uid: user.localId, uniqueId });

  expect(local.uploadJobId).toBe(`${local.recordOperationId}_${local.photoId}_upload`);

  await context.setOffline(false);
  await page.waitForFunction(() => navigator.onLine === true);

  let cloudRecord: { name: string; fields: Record<string, any> } | null = null;
  await expect.poll(async () => {
    const response = await request.post(
      `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`,
      {
        headers: { Authorization: `Bearer ${signedIn.idToken}` },
        data: {
          structuredQuery: {
            from: [{ collectionId: 'maintenanceRecords' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'userId' },
                op: 'EQUAL',
                value: { stringValue: user.localId },
              },
            },
          },
        },
      },
    );
    if (!response.ok()) return false;
    const documents = await response.json();
    cloudRecord = documents.flatMap((item: { document?: { name?: string; fields?: Record<string, any> } }) =>
      item.document?.fields?.notes?.stringValue === 'Offline receipt photo replay' && item.document.name
        ? [item.document]
        : [],
    )[0] ?? null;
    return Boolean(cloudRecord);
  }).toBe(true);
  expect(cloudRecord).toBeTruthy();
  const confirmedCloudRecord = cloudRecord!;
  const remoteRecordId = confirmedCloudRecord.name.split('/').pop()!;
  expect(confirmedCloudRecord.fields.receiptPhotos.arrayValue.values[0].mapValue.fields.id.stringValue).toBe(local.photoId);

  await expect.poll(async () => {
    const job = await readCloudDocument(request, signedIn.idToken, 'receiptPhotoJobs', local.uploadJobId);
    return job?.fields?.status?.stringValue;
  }).toBe('completed');
  const uploadJobRow = await readCloudDocument(request, signedIn.idToken, 'receiptPhotoJobs', local.uploadJobId);
  expect(uploadJobRow).toBeTruthy();
  expect(uploadJobRow?.fields).not.toHaveProperty('blob');
  await expect.poll(async () => {
    const jobs = await readIndexedDB(page, DB_NAME, 'receiptPhotoJobs') as Array<{ jobId: string; status: string }>;
    return jobs.find((job) => job.jobId === local.uploadJobId)?.status;
  }).toBe('completed');

  const uploadBlob = await page.evaluate(async ({ uid, photoId }) => {
    const { getPhotoCloudUrl } = await import(/* @vite-ignore */ '/src/services/photoService.ts');
    const url = await getPhotoCloudUrl(uid, photoId);
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      return { size: blob.size, type: blob.type };
    } finally {
      URL.revokeObjectURL(url);
    }
  }, { uid: user.localId, photoId: local.photoId });
  expect(uploadBlob).toEqual({ size: 6, type: 'image/webp' });


  // A second browser context represents another device: it has its own IndexedDB
  // and auth session, but shares the same account-owned cloud intent collection.
  const secondContext = await browser.newContext();
  await secondContext.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:5173' });
  const secondPage = await secondContext.newPage();
  await secondPage.goto('/robots.txt');
  await openAuthenticatedDashboard(secondPage, email, password, user.localId);
  await secondPage.waitForFunction(() => navigator.onLine === true);
  await secondPage.evaluate(async ({ photoId }) => {
    const { receiptPhotosTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    await receiptPhotosTable.put({
      id: photoId,
      blob: new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'image/webp' }),
      size: 4,
      createdAt: new Date(),
    });
  }, { photoId: local.photoId });
  const secondDeviceHasStaleBlob = await secondPage.evaluate(async (photoId) => {
    const { getPhotoBlob } = await import(/* @vite-ignore */ '/src/services/photoService.ts');
    return Boolean(await getPhotoBlob(photoId));
  }, local.photoId);
  expect(secondDeviceHasStaleBlob).toBe(true);

  await page.evaluate(async ({ uid, recordId }) => {
    const { IndexedDBMaintenanceRecordProvider } = await import(
      /* @vite-ignore */ '/src/services/providers/IndexedDBMaintenanceRecordProvider.ts'
    );
    await new IndexedDBMaintenanceRecordProvider(uid).updateMaintenanceRecord(String(recordId), {
      receiptPhotos: [],
    });
  }, { uid: user.localId, recordId: local.localRecordId });

  let deleteJobId: string | null = null;
  await expect.poll(async () => {
    const jobs = await readIndexedDB(page, DB_NAME, 'receiptPhotoJobs') as Array<{
      photoId: string; action: string; jobId: string;
    }>;
    deleteJobId = jobs.find((job) => job.photoId === local.photoId && job.action === 'delete')?.jobId ?? null;
    return deleteJobId;
  }).toBeTruthy();
  const deleteJob = deleteJobId!;

  await expect.poll(async () => {
    const jobRows = await readIndexedDB(page, DB_NAME, 'receiptPhotoJobs') as Array<{
      jobId: string; status: string;
    }>;
    const job = jobRows.find((entry) => entry.jobId === deleteJob);
    return job?.status;
  }).toBe('completed');

  await expect.poll(async () => {
    const record = await readCloudDocument(request, signedIn.idToken, 'maintenanceRecords', remoteRecordId);
    return record?.fields?.revision?.integerValue;
  }).toBe('2');
  const updatedCloudRecord = await readCloudDocument(request, signedIn.idToken, 'maintenanceRecords', remoteRecordId);
  expect(updatedCloudRecord).toBeTruthy();
  expect(updatedCloudRecord?.fields?.receiptPhotos?.arrayValue?.values ?? []).toHaveLength(0);

  const localBlobAfterDelete = await page.evaluate(async (photoId) => {
    const { getPhotoBlob } = await import(/* @vite-ignore */ '/src/services/photoService.ts');
    return Boolean(await getPhotoBlob(photoId));
  }, local.photoId);
  expect(localBlobAfterDelete).toBe(false);

  const cloudPhotoAfterDelete = await page.evaluate(async ({ uid, photoId }) => {
    const { getPhotoCloudUrl } = await import(/* @vite-ignore */ '/src/services/photoService.ts');
    try {
      const url = await getPhotoCloudUrl(uid, photoId);
      URL.revokeObjectURL(url);
      return true;
    } catch (error) {
      return (error as { code?: string })?.code === 'storage/object-not-found';
    }
  }, { uid: user.localId, photoId: local.photoId });
  expect(cloudPhotoAfterDelete).toBe(true);

  const cloudDeleteJob = await readCloudDocument(request, signedIn.idToken, 'receiptPhotoJobs', deleteJob);
  expect(cloudDeleteJob?.fields?.status?.stringValue).toBe('completed');

  await expect.poll(async () => secondPage.evaluate(async (photoId) => {
    const { getPhotoBlob } = await import(/* @vite-ignore */ '/src/services/photoService.ts');
    return Boolean(await getPhotoBlob(photoId));
  }, local.photoId)).toBe(false);

  await expect.poll(async () => secondPage.evaluate(async (photoId) => {
    const { receiptPhotoJobsTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
    const jobs = await receiptPhotoJobsTable.where('photoId').equals(photoId).toArray();
    return jobs.find((job: { action: string }) => job.action === 'delete')?.status;
  }, local.photoId)).toBe('completed');

  await secondContext.close();
});
