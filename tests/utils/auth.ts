import { Page, request } from '@playwright/test';

const AUTH_EMULATOR_URL = 'http://127.0.0.1:9099';
const FIRESTORE_EMULATOR_URL = 'http://127.0.0.1:8081';
const PROJECT_ID = 'demo-test-project';

export async function createTestUser(email: string, password: string) {
  const context = await request.newContext();

  try {
    // Add retry logic for cases where emulator might be slow to respond initially
    for (let i = 0; i < 5; i++) {
      try {
        const response = await context.post(
          `${AUTH_EMULATOR_URL}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
          {
            data: {
              email,
              password,
              returnSecureToken: true,
            },
          },
        );
        if (response.ok()) return await response.json();

        const error = await response.text();
        console.warn(`Attempt ${i + 1} to create user failed: ${error}`);
      } catch (err) {
        console.warn(`Attempt ${i + 1} to create user failed with connection error: ${err}`);
        if (i === 4) throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return null;
  } finally {
    await context.dispose();
  }
}

export async function signInTestUser(page: Page, email: string, password: string) {
  if (page.url() === 'about:blank' || !page.url().startsWith('http://127.0.0.1:5173')) {
    await page.goto('/');
  }

  // Change identity through the same Firebase Auth SDK instance used by the app.
  // Editing its localStorage persistence directly bypasses Auth observers and session fencing.
  const { localId, idToken } = await page.evaluate(async ({ email, password }) => {
    const [{ auth }, { signInWithEmailAndPassword, signOut }] = await Promise.all([
      import(/* @vite-ignore */ '/src/services/firebase.ts'),
      import(/* @vite-ignore */ '/tests/fixtures/firebase-auth-browser.ts'),
    ]);

    await auth.authStateReady();
    if (auth.currentUser) {
      await signOut(auth);
    }

    const credential = await signInWithEmailAndPassword(auth, email, password);
    return {
      localId: credential.user.uid,
      idToken: await credential.user.getIdToken(),
    };
  }, { email, password });

  // Store user data in Firestore Emulator using the token issued by the browser SDK.
  const context = await request.newContext();
  try {
    const response = await context.patch(
      `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${localId}`,
      {
        headers: { Authorization: `Bearer ${idToken}` },
        data: {
          fields: {
            uid: { stringValue: localId },
            email: { stringValue: email },
            displayName: { stringValue: email.split('@')[0] },
            photoURL: { nullValue: null },
            fcmToken: { nullValue: null },
            createdAt: { timestampValue: new Date().toISOString() },
            lastLoginAt: { timestampValue: new Date().toISOString() },
          },
        },
      },
    );

    if (!response.ok()) {
      throw new Error(`Failed to seed Firestore user profile: ${response.status()} ${await response.text()}`);
    }
  } finally {
    await context.dispose();
  }

  return { localId, idToken };
}

export async function getUserFromDatabase(userId: string) {
  const context = await request.newContext();
  const response = await context.get(
    `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${userId}`,
  );

  if (response.ok()) {
    const data = await response.json();
    const fields = data.fields;
    return {
      uid: fields.uid?.stringValue,
      email: fields.email?.stringValue,
      displayName: fields.displayName?.stringValue,
      photoURL: fields.photoURL?.stringValue || null,
      fcmToken: fields.fcmToken?.stringValue || null,
      createdAt: fields.createdAt?.timestampValue,
      lastLoginAt: fields.lastLoginAt?.timestampValue,
    };
  }
  return null;
}

export async function clearFirestoreData() {
  const context = await request.newContext();
  await context.delete(
    `${FIRESTORE_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
  );
}
