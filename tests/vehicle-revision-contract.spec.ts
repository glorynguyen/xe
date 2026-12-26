import { expect, test } from '@playwright/test';
import { createTestUser, signInTestUser } from './utils/auth';
import { ensureOnDashboard } from './fixtures';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE_EMULATOR_URL = 'http://127.0.0.1:8081';

test('enforces Vehicle revision increments and reports stale bases as conflicts', async ({
  page,
  request,
}) => {
  const uniqueId = Date.now().toString();
  const email = `vehicle-revision-${uniqueId}@example.com`;
  const password = 'password123';
  const legacyVehicleId = `legacy-revision-${uniqueId}`;

  await page.goto('/robots.txt');
  const user = await createTestUser(email, password);
  if (!user) throw new Error('Auth Emulator must create the test account');

  await page.addInitScript((uid: string) => {
    window.localStorage.setItem(`migration_completed_${uid}`, 'true');
  }, user.localId);
  const signedIn = await signInTestUser(page, email, password);
  await page.goto('/');
  await ensureOnDashboard(page);

  const documentUrl = (documentId: string) =>
    `${FIRESTORE_EMULATOR_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/vehicles/${documentId}`;
  const legacyResponse = await request.patch(documentUrl(legacyVehicleId), {
    headers: { Authorization: 'Bearer owner' },
    data: {
      fields: {
        userId: { stringValue: user.localId },
        nickname: { stringValue: 'Legacy vehicle' },
      },
    },
  });
  expect(legacyResponse.ok(), 'Emulator should seed a legacy document without revision').toBe(true);

  const vehicleId = `revision-${uniqueId}`;
  const authHeaders = { Authorization: `Bearer ${signedIn.idToken}` };
  const invalidCreateResponse = await request.patch(documentUrl(vehicleId), {
    headers: authHeaders,
    data: {
      fields: {
        userId: { stringValue: user.localId },
        nickname: { stringValue: 'Missing revision' },
      },
    },
  });
  expect(invalidCreateResponse.status()).toBe(403);

  const createResponse = await request.patch(documentUrl(vehicleId), {
    headers: authHeaders,
    data: {
      fields: {
        userId: { stringValue: user.localId },
        nickname: { stringValue: 'Revision vehicle' },
        revision: { integerValue: '1' },
        lifecycle: { stringValue: 'active' },
      },
    },
  });
  expect(createResponse.ok(), 'Rules should allow a Vehicle created at revision 1').toBe(true);

  const result = await page.evaluate(
    async ({ uid, uniqueId, legacyVehicleId }) => {
      const { db } = await import(/* @vite-ignore */ '/src/services/firebase.ts');
      const { updateVehicleWithRevision } = await import(
        /* @vite-ignore */ '/src/services/vehicleRevision.ts'
      );

      const firstRevision = await updateVehicleWithRevision(
        db,
        uid,
        `revision-${uniqueId}`,
        { nickname: 'Revision two' },
        1,
      );
      const secondRevision = await updateVehicleWithRevision(
        db,
        uid,
        `revision-${uniqueId}`,
        { nickname: 'Revision three' },
        firstRevision,
      );

      let staleConflict: {
        name: string;
        expectedRevision?: number;
        actualRevision?: number;
      } | null = null;
      try {
        await updateVehicleWithRevision(
          db,
          uid,
          `revision-${uniqueId}`,
          { nickname: 'Stale write' },
          1,
        );
      } catch (error) {
        staleConflict =
          error instanceof Error
            ? {
                name: error.name,
                expectedRevision:
                  error instanceof Error && 'expectedRevision' in error
                    ? Number(error.expectedRevision)
                    : undefined,
                actualRevision:
                  error instanceof Error && 'actualRevision' in error
                    ? Number(error.actualRevision)
                    : undefined,
              }
            : null;
      }

      const concurrentResults = await Promise.all([
        updateVehicleWithRevision(
          db,
          uid,
          `revision-${uniqueId}`,
          { nickname: 'Concurrent A' },
          secondRevision,
        ).then(
          (revision) => ({ status: 'updated', revision }),
          (error: unknown) => ({
            status: 'conflict',
            name: error instanceof Error ? error.name : 'UnknownError',
          }),
        ),
        updateVehicleWithRevision(
          db,
          uid,
          `revision-${uniqueId}`,
          { nickname: 'Concurrent B' },
          secondRevision,
        ).then(
          (revision) => ({ status: 'updated', revision }),
          (error: unknown) => ({
            status: 'conflict',
            name: error instanceof Error ? error.name : 'UnknownError',
          }),
        ),
      ]);

      const legacyRevision = await updateVehicleWithRevision(
        db,
        uid,
        legacyVehicleId,
        { nickname: 'Legacy upgraded' },
        0,
      );

      return {
        firstRevision,
        secondRevision,
        staleConflict,
        concurrentResults,
        legacyRevision,
      };
    },
    { uid: user.localId, uniqueId, legacyVehicleId },
  );

  expect(result.firstRevision).toBe(2);
  expect(result.secondRevision).toBe(3);
  expect(result.staleConflict).toEqual({
    name: 'VehicleRevisionConflictError',
    expectedRevision: 1,
    actualRevision: 3,
  });
  expect(result.concurrentResults.filter((entry) => entry.status === 'updated')).toHaveLength(1);
  // The Firestore Rules may reject the losing concurrent commit before the
  // client transaction can surface VehicleRevisionConflictError. The contract
  // here is that exactly one write succeeds and the competing stale write is
  // rejected; the explicit error type is asserted by the sequential stale-base
  // check above.
  expect(result.concurrentResults.filter((entry) => entry.status === 'conflict')).toHaveLength(1);
  const finalVehicleResponse = await request.get(documentUrl(vehicleId), { headers: authHeaders });
  expect(finalVehicleResponse.ok()).toBe(true);
  const finalVehicle = await finalVehicleResponse.json();
  expect(finalVehicle.fields.revision.integerValue).toBe('4');

  const invalidUpdateResponse = await request.patch(documentUrl(vehicleId), {
    headers: authHeaders,
    data: {
      fields: {
        userId: { stringValue: user.localId },
        nickname: { stringValue: 'Bypass revision check' },
        revision: { integerValue: '4' },
      },
    },
  });
  expect(invalidUpdateResponse.status()).toBe(403);

  expect(result.legacyRevision).toBe(1);
  const legacyResponseAfterUpdate = await request.get(documentUrl(legacyVehicleId), {
    headers: authHeaders,
  });
  expect(legacyResponseAfterUpdate.ok()).toBe(true);
  const legacyVehicle = await legacyResponseAfterUpdate.json();
  expect(legacyVehicle.fields.revision.integerValue).toBe('1');
  expect(legacyVehicle.fields.nickname.stringValue).toBe('Legacy upgraded');
});
