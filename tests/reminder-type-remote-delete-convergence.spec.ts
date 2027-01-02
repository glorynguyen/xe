import { expect, test } from '@playwright/test';

test('reconciles a remote ReminderType hard-delete across two authenticated browser contexts', async ({
  browser,
}) => {
  test.skip(test.info().project.name !== 'chromium', 'Runs once against the Firebase Emulator.');

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    await Promise.all([pageA.goto('/'), pageB.goto('/')]);

    const credentials = await pageA.evaluate(async () => {
      const [{ auth, db }, authSdk, firestoreSdk, providerModule] = await Promise.all([
        import('/src/services/firebase.ts'),
        import('firebase/auth'),
        import('firebase/firestore'),
        import('/src/services/providers/FirestoreReminderTypeProvider.ts'),
      ]);

      const email = `reminder-snapshot-${crypto.randomUUID()}@example.test`;
      const password = 'ReminderSnapshotTest123!';
      const credential = await authSdk.createUserWithEmailAndPassword(auth, email, password);
      const uid = credential.user.uid;

      await firestoreSdk.setDoc(
        firestoreSdk.doc(db, 'reminderTypes', 'remote-delete-convergence'),
        { userId: uid, name: 'Remote reminder', isCustom: true },
      );

      const provider = new providerModule.FirestoreReminderTypeSnapshotProvider(uid);
      provider.subscribeRemoteSnapshots();

      return { email, password, uid };
    });

    await expect.poll(async () => pageA.evaluate(async () => {
      const { reminderTypesTable } = await import('/src/services/localDb.ts');
      return Boolean(await reminderTypesTable.get('remote-delete-convergence'));
    })).toBe(true);

    const secondUid = await pageB.evaluate(async ({ email, password }) => {
      const [{ auth }, authSdk] = await Promise.all([
        import('/src/services/firebase.ts'),
        import('firebase/auth'),
      ]);
      const credential = await authSdk.signInWithEmailAndPassword(auth, email, password);
      return credential.user.uid;
    }, credentials);

    expect(secondUid).toBe(credentials.uid);

    await pageB.evaluate(async () => {
      const [{ db }, firestoreSdk] = await Promise.all([
        import('/src/services/firebase.ts'),
        import('firebase/firestore'),
      ]);
      await firestoreSdk.deleteDoc(
        firestoreSdk.doc(db, 'reminderTypes', 'remote-delete-convergence'),
      );
    });

    await expect.poll(async () => pageA.evaluate(async () => {
      const { reminderTypesTable } = await import('/src/services/localDb.ts');
      return Boolean(await reminderTypesTable.get('remote-delete-convergence'));
    })).toBe(false);

    const retainedIdentity = await pageA.evaluate(async () => {
      const { syncIdentityMapTable } = await import('/src/services/localDb.ts');
      return syncIdentityMapTable
        .where('[userId+entityType+remoteId]')
        .equals([
          (await import('/src/services/firebase.ts')).auth.currentUser!.uid,
          'reminderType',
          'remote-delete-convergence',
        ])
        .first();
    });
    expect(retainedIdentity).toEqual(expect.objectContaining({
      localId: 'remote-delete-convergence',
      remoteId: 'remote-delete-convergence',
    }));
  } finally {
    await Promise.all([contextA.close(), contextB.close()]);
  }
});
