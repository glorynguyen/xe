import { expect, test, type APIRequestContext } from '@playwright/test';
import { createTestUser } from './utils/auth';

const PROJECT_ID = 'demo-test-project';
const FIRESTORE = 'http://127.0.0.1:8081';
const url = (collection: string, id: string) =>
  `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${id}`;

async function createOwner() {
  const user = await createTestUser(`vehicle-rules-${Date.now()}-${Math.random()}@example.com`, 'password123');
  if (!user) throw new Error('Auth Emulator must create the test account');
  return user;
}

async function seed(request: APIRequestContext, collection: string, id: string, fields: Record<string, unknown>) {
  const encoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') encoded[key] = { stringValue: value };
    else if (typeof value === 'number') encoded[key] = { integerValue: String(value) };
    else if (typeof value === 'boolean') encoded[key] = { booleanValue: value };
  }
  const response = await request.patch(url(collection, id), {
    headers: { Authorization: 'Bearer owner' },
    data: { fields: encoded },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

test('Vehicle delete fence blocks parent deletion and vehicle-bound writes after reservation', async ({ request }) => {
  const owner = await createOwner();
  const vehicleId = `fence-${Date.now()}`;
  const auth = { Authorization: `Bearer ${owner.idToken}` };
  await seed(request, 'vehicles', vehicleId, {
    userId: owner.localId, revision: 2, lifecycle: 'deleting', deleteOperationId: 'delete-op',
  });

  const parentDelete = await request.delete(url('vehicles', vehicleId), { headers: auth });
  expect(parentDelete.status()).toBe(403);

  const admin = await createOwner();
  await seed(request, 'users', admin.localId, { role: 'admin' });
  const adminDelete = await request.delete(url('vehicles', vehicleId), {
    headers: { Authorization: `Bearer ${admin.idToken}` },
  });
  expect(adminDelete.status()).toBe(403);

  for (const collection of ['oilChanges', 'maintenanceRecords', 'inspectionChecklistStates', 'inspectionLogs', 'vehicleDocuments']) {
    const create = await request.patch(url(collection, `new-${collection}`), {
      headers: auth,
      data: { fields: {
        userId: { stringValue: owner.localId },
        vehicleId: { stringValue: vehicleId },
      } },
    });
    expect(create.status(), collection).toBe(403);
  }

  const scopedReminder = await request.patch(url('reminderTypes', 'scoped-reminder'), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: vehicleId },
      name: { stringValue: 'Scoped' },
    } },
  });
  expect(scopedReminder.status()).toBe(403);

  const userWideReminder = await request.patch(url('reminderTypes', 'user-wide-reminder'), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      name: { stringValue: 'User wide' },
    } },
  });
  expect(userWideReminder.ok()).toBe(true);

  const mutateFence = await request.patch(url('vehicles', vehicleId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      revision: { integerValue: '3' },
      lifecycle: { stringValue: 'active' },
      deleteOperationId: { stringValue: 'delete-op' },
    } },
  });
  expect(mutateFence.status()).toBe(403);

  const preserveFence = await request.patch(url('vehicles', vehicleId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      revision: { integerValue: '3' },
      lifecycle: { stringValue: 'deleting' },
      deleteOperationId: { stringValue: 'delete-op' },
    } },
  });
  expect(preserveFence.status()).toBe(403);
});

test('active parent permits valid child writes; deleting parent still permits owner child deletes', async ({ request }) => {
  const owner = await createOwner();
  const vehicleId = `active-${Date.now()}`;
  const auth = { Authorization: `Bearer ${owner.idToken}` };
  await seed(request, 'vehicles', vehicleId, { userId: owner.localId, revision: 1, lifecycle: 'active' });

  const childCollections = [
    'oilChanges',
    'maintenanceRecords',
    'reminderTypes',
    'inspectionChecklistStates',
    'vehicleDocuments',
  ];
  const childIds = new Map<string, string>();

  const unreceiptedCreate = await request.patch(url('vehicleDocuments', `unreceipted-${Date.now()}`), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: vehicleId },
      type: { stringValue: 'insurance' },
      title: { stringValue: 'Unreceipted document' },
    } },
  });
  expect(unreceiptedCreate.status()).toBe(403);

  for (const collection of childCollections) {
    const childId = `child-${collection}-${Date.now()}`;
    const create = await request.patch(url(collection, childId), {
      headers: auth,
      data: { fields: {
        userId: { stringValue: owner.localId },
        vehicleId: { stringValue: vehicleId },
        ...(['oilChanges', 'vehicleDocuments'].includes(collection) ? {
          revision: { integerValue: '1' },
          createOperationId: { stringValue: `create-${childId}` },
          lastMutationOperationId: { stringValue: `create-${childId}` },
          lastMutationRevision: { integerValue: '1' },
          isDeleted: { booleanValue: false },
        } : {}),
      } },
    });
    expect(create.ok(), collection).toBe(true);
    childIds.set(collection, childId);
  }

  // Inspection Logs require a server-assigned updatedAt and a create receipt.
  // Use the Firestore commit endpoint's REQUEST_TIME transform so the rule's
  // request.resource.data.updatedAt == request.time invariant is exercised.
  const inspectionLogId = `child-inspectionLogs-${Date.now()}`;
  const inspectionLogCreate = await request.post(
    `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`,
    {
      headers: auth,
      data: {
        writes: [{
          update: {
            name: `projects/${PROJECT_ID}/databases/(default)/documents/inspectionLogs/${inspectionLogId}`,
            fields: {
              userId: { stringValue: owner.localId },
              vehicleId: { stringValue: vehicleId },
              vehicleName: { stringValue: 'Rules test vehicle' },
              date: { timestampValue: '2027-01-01T00:00:00.000Z' },
              itemCount: { integerValue: '1' },
              totalItems: { integerValue: '1' },
              isDeleted: { booleanValue: false },
              createOperationId: { stringValue: `create-${inspectionLogId}` },
              lastMutationOperationId: { stringValue: `create-${inspectionLogId}` },
            },
          },
          updateMask: { fieldPaths: [
            'userId', 'vehicleId', 'vehicleName', 'date', 'itemCount', 'totalItems',
            'isDeleted', 'createOperationId', 'lastMutationOperationId',
          ] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        }],
      },
    },
  );
  expect(inspectionLogCreate.ok(), await inspectionLogCreate.text()).toBe(true);
  childIds.set('inspectionLogs', inspectionLogId);

  const activeDocumentId = childIds.get('vehicleDocuments')!;
  const unreceiptedUpdate = await request.patch(url('vehicleDocuments', activeDocumentId), {
    headers: auth,
    data: { fields: { title: { stringValue: 'Bypass update' } } },
  });
  expect(unreceiptedUpdate.status()).toBe(403);
  const activePhysicalDelete = await request.delete(url('vehicleDocuments', activeDocumentId), { headers: auth });
  expect(activePhysicalDelete.status()).toBe(403);

  await seed(request, 'vehicles', vehicleId, {
    userId: owner.localId, revision: 2, lifecycle: 'deleting', deleteOperationId: 'delete-op',
  });
  for (const collection of childCollections) {
    const childId = childIds.get(collection)!;
    const blockedUpdate = await request.patch(url(collection, childId), {
      headers: auth,
      data: { fields: {
        userId: { stringValue: owner.localId },
        vehicleId: { stringValue: vehicleId },
        note: { stringValue: 'must be blocked after reservation' },
      } },
    });
    expect(blockedUpdate.status(), collection).toBe(403);

    const childDelete = await request.delete(url(collection, childId), { headers: auth });
    expect(childDelete.ok(), collection).toBe(true);
  }

  const missingParentChild = await request.patch(url('maintenanceRecords', 'missing-parent-child'), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: 'does-not-exist' },
    } },
  });
  expect(missingParentChild.status()).toBe(403);

  const numericLegacyUpdate = await request.patch(url('maintenanceRecords', 'legacy-numeric'), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { integerValue: '1' },
    } },
  });
  expect(numericLegacyUpdate.status()).toBe(403);
});

test('reminder type get permits authenticated missing-ID checks but protects existing documents', async ({ request }) => {
  const owner = await createOwner();
  const other = await createOwner();
  const ownId = 'reminder-owner-' + Date.now();
  const foreignId = 'reminder-foreign-' + Date.now();
  const missingId = 'reminder-missing-' + Date.now();
  await seed(request, 'reminderTypes', ownId, { userId: owner.localId, name: 'Owner reminder' });
  await seed(request, 'reminderTypes', foreignId, { userId: other.localId, name: 'Foreign reminder' });

  const get = (id: string, token: string) =>
    request.get(url('reminderTypes', id), { headers: { Authorization: 'Bearer ' + token } });

  const missing = await get(missingId, owner.idToken);
  expect(missing.status()).toBe(404);
  const own = await get(ownId, owner.idToken);
  expect(own.ok()).toBe(true);
  const foreign = await get(foreignId, owner.idToken);
  expect(foreign.status()).toBe(403);
});

test('scoped reminder type migration creates the child with its final remote Vehicle ID', async ({ request }) => {
  const owner = await createOwner();
  const auth = { Authorization: `Bearer ${owner.idToken}` };
  const reminderTypeId = `migration-reminder-${Date.now()}`;
  const vehicleId = `migration-vehicle-${Date.now()}`;

  // Initial migration must create the Vehicle first so a scoped reminder type
  // can be created with its final remote parent ID in a single immutable write.
  await seed(request, 'vehicles', vehicleId, {
    userId: owner.localId,
    revision: 1,
    lifecycle: 'active',
  });

  const createReminderType = await request.patch(url('reminderTypes', reminderTypeId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      name: { stringValue: 'Vehicle-scoped reminder' },
      isCustom: { booleanValue: true },
      vehicleId: { stringValue: vehicleId },
    } },
  });
  expect(createReminderType.ok(), await createReminderType.text()).toBe(true);

  const migratedReminderType = await request.get(url('reminderTypes', reminderTypeId), {
    headers: auth,
  });
  expect(migratedReminderType.ok()).toBe(true);
  const document = await migratedReminderType.json();
  expect(document.fields.userId.stringValue).toBe(owner.localId);
  expect(document.fields.name.stringValue).toBe('Vehicle-scoped reminder');
  expect(document.fields.vehicleId.stringValue).toBe(vehicleId);
});


test('Rules preserve legacy compatibility and reject invalid or cross-account child references', async ({ request }) => {
  const owner = await createOwner();
  const other = await createOwner();
  const auth = { Authorization: `Bearer ${owner.idToken}` };
  const legacyVehicleId = `legacy-active-${Date.now()}`;
  const unknownVehicleId = `unknown-state-${Date.now()}`;
  const foreignVehicleId = `foreign-parent-${Date.now()}`;

  // Missing lifecycle is active only for legacy parent documents.
  await seed(request, 'vehicles', legacyVehicleId, { userId: owner.localId, revision: 1 });
  const legacyChild = await request.patch(url('maintenanceRecords', `legacy-child-${Date.now()}`), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: legacyVehicleId },
    } },
  });
  expect(legacyChild.ok()).toBe(true);

  // Unknown lifecycle values fail closed.
  await seed(request, 'vehicles', unknownVehicleId, {
    userId: owner.localId, revision: 1, lifecycle: 'archived',
  });
  const unknownChild = await request.patch(url('maintenanceRecords', `unknown-child-${Date.now()}`), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: unknownVehicleId },
    } },
  });
  expect(unknownChild.status()).toBe(403);

  // A parent owned by another account cannot authorize this user's child.
  await seed(request, 'vehicles', foreignVehicleId, {
    userId: other.localId, revision: 1, lifecycle: 'active',
  });
  const crossAccountChild = await request.patch(url('maintenanceRecords', `foreign-child-${Date.now()}`), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: foreignVehicleId },
    } },
  });
  expect(crossAccountChild.status()).toBe(403);

  // Child ownership and parent association are immutable after creation.
  const activeVehicleId = `immutable-parent-${Date.now()}`;
  const otherActiveVehicleId = `other-active-parent-${Date.now()}`;
  await seed(request, 'vehicles', activeVehicleId, {
    userId: owner.localId, revision: 1, lifecycle: 'active',
  });
  await seed(request, 'vehicles', otherActiveVehicleId, {
    userId: owner.localId, revision: 1, lifecycle: 'active',
  });
  const childId = `immutable-child-${Date.now()}`;
  const childCreate = await request.patch(url('maintenanceRecords', childId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: activeVehicleId },
    } },
  });
  expect(childCreate.ok()).toBe(true);

  const changeOwner = await request.patch(url('maintenanceRecords', childId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: other.localId },
      vehicleId: { stringValue: activeVehicleId },
    } },
  });
  expect(changeOwner.status()).toBe(403);

  const changeParent = await request.patch(url('maintenanceRecords', childId), {
    headers: auth,
    data: { fields: {
      userId: { stringValue: owner.localId },
      vehicleId: { stringValue: otherActiveVehicleId },
    } },
  });
  expect(changeParent.status()).toBe(403);
});

test('Vehicle creation requires active lifecycle and forbids client reservation fields', async ({ request }) => {
  const owner = await createOwner();
  const auth = { Authorization: `Bearer ${owner.idToken}` };
  const create = (id: string, fields: Record<string, unknown>) =>
    request.patch(url('vehicles', id), {
      headers: auth,
      data: { fields: {
        userId: { stringValue: owner.localId },
        revision: { integerValue: '1' },
        ...fields,
      } },
    });

  const missingLifecycle = await create(`missing-lifecycle-${Date.now()}`, {});
  expect(missingLifecycle.status()).toBe(403);

  const unknownLifecycle = await create(`unknown-lifecycle-${Date.now()}`, {
    lifecycle: { stringValue: 'archived' },
  });
  expect(unknownLifecycle.status()).toBe(403);

  const clientReservation = await create(`client-reservation-${Date.now()}`, {
    lifecycle: { stringValue: 'active' },
    deleteOperationId: { stringValue: 'client-chosen-operation' },
  });
  expect(clientReservation.status()).toBe(403);

  const valid = await create(`valid-active-${Date.now()}`, {
    lifecycle: { stringValue: 'active' },
  });
  expect(valid.ok()).toBe(true);
});


test('owners can query their own Vehicles while cross-account and unscoped list queries are denied', async ({ request }) => {
  const owner = await createOwner();
  const other = await createOwner();
  const ownVehicleId = `owner-list-${Date.now()}`;
  const foreignVehicleId = `foreign-list-${Date.now()}`;

  // Seed as the Emulator's privileged test principal; assertions below use real Auth tokens.
  await seed(request, 'vehicles', ownVehicleId, {
    userId: owner.localId,
    revision: 1,
    lifecycle: 'active',
  });
  await seed(request, 'vehicles', foreignVehicleId, {
    userId: other.localId,
    revision: 1,
    lifecycle: 'active',
  });

  const runQuery = (token: string, userId?: string) =>
    request.post(`${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        structuredQuery: {
          from: [{ collectionId: 'vehicles' }],
          ...(userId
            ? {
                where: {
                  fieldFilter: {
                    field: { fieldPath: 'userId' },
                    op: 'EQUAL',
                    value: { stringValue: userId },
                  },
                },
              }
            : {}),
        },
      },
    });

  const ownQuery = await runQuery(owner.idToken, owner.localId);
  expect(ownQuery.ok(), await ownQuery.text()).toBe(true);
  const ownRows = await ownQuery.json();
  expect(
    ownRows.some((row: { document?: { name?: string } }) =>
      row.document?.name?.endsWith(`/vehicles/${ownVehicleId}`),
    ),
  ).toBe(true);
  expect(
    ownRows.some((row: { document?: { name?: string } }) =>
      row.document?.name?.endsWith(`/vehicles/${foreignVehicleId}`),
    ),
  ).toBe(false);

  const crossAccountQuery = await runQuery(owner.idToken, other.localId);
  expect(crossAccountQuery.status()).toBe(403);

  const unscopedQuery = await runQuery(owner.idToken);
  expect(unscopedQuery.status()).toBe(403);
});

test('admins may delete children while the owner remains the only parent writer', async ({ request }) => {
  const owner = await createOwner();
  const admin = await createOwner();
  const vehicleId = `admin-child-parent-${Date.now()}`;
  const childId = `admin-child-${Date.now()}`;
  await seed(request, 'users', admin.localId, { role: 'admin' });
  await seed(request, 'vehicles', vehicleId, {
    userId: owner.localId, revision: 1, lifecycle: 'active',
  });
  await seed(request, 'maintenanceRecords', childId, {
    userId: owner.localId, vehicleId,
  });

  const adminDelete = await request.delete(url('maintenanceRecords', childId), {
    headers: { Authorization: `Bearer ${admin.idToken}` },
  });
  expect(adminDelete.ok()).toBe(true);

  const adminParentDelete = await request.delete(url('vehicles', vehicleId), {
    headers: { Authorization: `Bearer ${admin.idToken}` },
  });
  expect(adminParentDelete.status()).toBe(403);
});


test('owners can query their own reminder types while cross-account and unscoped list queries are denied', async ({ request }) => {
  const owner = await createOwner();
  const other = await createOwner();
  const ownId = `owner-reminder-list-${Date.now()}`;
  const foreignId = `foreign-reminder-list-${Date.now()}`;

  await seed(request, 'reminderTypes', ownId, {
    userId: owner.localId,
    name: 'Owner reminder',
  });
  await seed(request, 'reminderTypes', foreignId, {
    userId: other.localId,
    name: 'Foreign reminder',
  });

  const runQuery = (token: string, userId?: string) =>
    request.post(`${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        structuredQuery: {
          from: [{ collectionId: 'reminderTypes' }],
          ...(userId
            ? {
                where: {
                  fieldFilter: {
                    field: { fieldPath: 'userId' },
                    op: 'EQUAL',
                    value: { stringValue: userId },
                  },
                },
              }
            : {}),
        },
      },
    });

  const ownQuery = await runQuery(owner.idToken, owner.localId);
  expect(ownQuery.ok(), await ownQuery.text()).toBe(true);
  const ownRows = await ownQuery.json();
  expect(
    ownRows.some((row: { document?: { name?: string } }) =>
      row.document?.name?.endsWith(`/reminderTypes/${ownId}`),
    ),
  ).toBe(true);
  expect(
    ownRows.some((row: { document?: { name?: string } }) =>
      row.document?.name?.endsWith(`/reminderTypes/${foreignId}`),
    ),
  ).toBe(false);

  const crossAccountQuery = await runQuery(owner.idToken, other.localId);
  expect(crossAccountQuery.status()).toBe(403);

  const unscopedQuery = await runQuery(owner.idToken);
  expect(unscopedQuery.status()).toBe(403);
});

test('Vehicle delete fence rejects otherwise-valid Fuel Record and Vehicle-scoped Parts updates after reservation', async ({ request }) => {
  const owner = await createOwner();
  const auth = { Authorization: `Bearer ${owner.idToken}` };

  // Keep each collection's lifecycle fixture independent. Reserving deletion
  // for Fuel Records must not leave the shared parent deleting before Parts'
  // positive-path assertion runs.
  for (const collection of ['fuelRecords', 'parts']) {
    const vehicleId = `fuel-parts-fence-${collection}-${Date.now()}`;
    const childId = `fence-${collection}-${Date.now()}`;
    const createOperationId = `create-${childId}`;

    await seed(request, 'vehicles', vehicleId, {
      userId: owner.localId,
      revision: 1,
      lifecycle: 'active',
    });

    // Seed the complete immutable create receipt, then prove a normal revisioned
    // update succeeds while this collection's parent is active. This prevents
    // the later 403 from passing merely because the child payload is invalid.
    await seed(request, collection, childId, {
      userId: owner.localId,
      vehicleId,
      revision: 1,
      createOperationId,
      lastMutationOperationId: createOperationId,
      lastMutationRevision: 1,
      isDeleted: false,
      note: 'before reservation',
    });

    const patchChild = (revision: number, operationId: string, note: string) =>
      request.patch(
        `${url(collection, childId)}?updateMask.fieldPaths=revision&updateMask.fieldPaths=lastMutationOperationId&updateMask.fieldPaths=lastMutationRevision&updateMask.fieldPaths=note`,
        {
          headers: auth,
          data: { fields: {
            revision: { integerValue: String(revision) },
            lastMutationOperationId: { stringValue: operationId },
            lastMutationRevision: { integerValue: String(revision) },
            note: { stringValue: note },
          } },
        },
      );

    const activeUpdate = await patchChild(2, `active-update-${childId}`, 'active parent update');
    expect(activeUpdate.ok(), `${collection} must allow a valid update while Vehicle is active: ${await activeUpdate.text()}`).toBe(true);

    await seed(request, 'vehicles', vehicleId, {
      userId: owner.localId,
      revision: 2,
      lifecycle: 'deleting',
      deleteOperationId: `delete-${collection}`,
    });

    const blockedUpdate = await patchChild(3, `blocked-update-${childId}`, 'must be blocked');
    expect(blockedUpdate.status(), `${collection} must reject a valid revisioned update after delete reservation`).toBe(403);
  }
});
