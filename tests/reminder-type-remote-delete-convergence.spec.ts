import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE_EMULATOR_URL = 'http://127.0.0.1:8081';

test('reconciles a remote ReminderType hard-delete across two authenticated browser contexts', async ({
  browser,
  request,
}) => {
  test.skip(test.info().project.name !== 'chromium', 'Runs once against the Firebase Emulator.');

  const uniqueId = crypto.randomUUID();
  const email = `reminder-snapshot-${uniqueId}@example.test`;
  const password = 'ReminderSnapshotTest123!';
  const remoteId = `remote-delete-${uniqueId}`;
  const documentUrl = `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/reminderTypes/${remoteId}`;

  const createdUser = await createTestUser(email, password);
  if (!createdUser) throw new Error('Auth Emulator must create the test account');

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    await Promise.all([pageA.goto('/'), pageB.goto('/')]);

    const userA = await signInTestUser(pageA, email, password);
    const userB = await signInTestUser(pageB, email, password);
    expect(userA.localId).toBe(createdUser.localId);
    expect(userB.localId).toBe(userA.localId);

    const createResponse = await request.patch(documentUrl, {
      headers: { Authorization: `Bearer ${userA.idToken}` },
      data: {
        fields: {
          userId: { stringValue: userA.localId },
          name: { stringValue: 'Remote reminder' },
          isCustom: { booleanValue: true },
        },
      },
    });
    expect(createResponse.ok()).toBe(true);

    await pageA.evaluate(async () => {
      const { FirestoreReminderTypeSnapshotProvider } = await import(
        /* @vite-ignore */ '/src/services/providers/FirestoreReminderTypeProvider.ts'
      );
      const { auth } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
      const provider = new FirestoreReminderTypeSnapshotProvider(auth.currentUser!.uid);
      provider.subscribeRemoteSnapshots();
    });

    await expect.poll(async () => pageA.evaluate(async (id) => {
      const { reminderTypesTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      return Boolean(await reminderTypesTable.get(id));
    }, remoteId)).toBe(true);

    const deleteResponse = await request.delete(documentUrl, {
      headers: { Authorization: `Bearer ${userB.idToken}` },
    });
    expect(deleteResponse.ok()).toBe(true);

    await expect.poll(async () => pageA.evaluate(async (id) => {
      const { reminderTypesTable } = await import(/* @vite-ignore */ '/src/services/localDb.ts');
      return Boolean(await reminderTypesTable.get(id));
    }, remoteId)).toBe(false);

    const retainedIdentity = await pageA.evaluate(async ({ uid, id }) => {
      const { syncIdentityMapTable } = await import(
        /* @vite-ignore */ '/src/services/localDb.ts'
      );
      return syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([uid, 'reminderType', id])
        .first();
    }, { uid: userA.localId, id: remoteId });

    expect(retainedIdentity).toEqual(expect.objectContaining({
      localId: remoteId,
      remoteId,
    }));
  } finally {
    await Promise.all([contextA.close(), contextB.close()]);
  }
});
