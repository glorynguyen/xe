const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { HttpsError, onCall } = require('firebase-functions/v2/https');

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const CASCADE_COLLECTIONS = [
  'oilChanges',
  'maintenanceRecords',
  'reminderTypes',
  'inspectionChecklistStates',
  'inspectionLogs',
  'vehicleDocuments',
];

function fail(code, message, reason) {
  throw new HttpsError(code, message, { reason });
}

function requireAuth(request) {
  const uid = request.auth?.uid;
  if (typeof uid !== 'string' || uid.length === 0) {
    fail('unauthenticated', 'Authentication is required.', 'AUTH_REQUIRED');
  }
  return uid;
}

function requirePayload(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('invalid-argument', 'A request payload is required.', 'INVALID_PAYLOAD');
  }
}

function requireVehicleId(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 1500 ||
    value.includes('/')
  ) {
    fail('invalid-argument', 'vehicleId must be a valid remote document ID.', 'INVALID_VEHICLE_ID');
  }
  return value;
}

function requireOperationId(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 128 ||
    value.includes('/')
  ) {
    fail(
      'invalid-argument',
      'operationId must be a non-empty ID of at most 128 characters without slashes.',
      'INVALID_OPERATION_ID',
    );
  }
  return value;
}

function requireBaseRevision(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail(
      'invalid-argument',
      'baseRevision must be a non-negative safe integer.',
      'INVALID_BASE_REVISION',
    );
  }
  return value;
}

function matchingReceipt(receipt, uid, vehicleId, operationId) {
  const data = receipt.data();
  return (
    data.operationId === operationId &&
    data.userId === uid &&
    data.vehicleId === vehicleId
  );
}

function assertReceiptAbsent(receipt) {
  if (receipt.exists) {
    fail(
      'already-exists',
      'A delete receipt already uses this operation ID.',
      'RECEIPT_COLLISION',
    );
  }
}

function assertOwner(vehicle, uid) {
  if (vehicle.userId !== uid) {
    fail('permission-denied', 'The Vehicle does not belong to this account.', 'OWNER_MISMATCH');
  }
}

function currentRevision(vehicle) {
  const revision = vehicle.revision === undefined ? 0 : vehicle.revision;
  if (!Number.isSafeInteger(revision) || revision < 0) {
    fail(
      'failed-precondition',
      'The Vehicle has an invalid revision and cannot be deleted safely.',
      'INVALID_STORED_REVISION',
    );
  }
  return revision;
}

function childQueries(vehicleId, uid) {
  const ids = [vehicleId];
  const numericId = Number(vehicleId);
  if (
    Number.isSafeInteger(numericId) &&
    numericId >= 0 &&
    String(numericId) === vehicleId
  ) {
    ids.push(numericId);
  }

  return CASCADE_COLLECTIONS.flatMap((collectionName) =>
    ids.map((id) =>
      db
        .collection(collectionName)
        .where('userId', '==', uid)
        .where('vehicleId', '==', id)
        .limit(1),
    ),
  );
}

async function reserveVehicleDeleteHandler(request) {
  const uid = requireAuth(request);
  requirePayload(request.data);

  const vehicleId = requireVehicleId(request.data.vehicleId);
  const operationId = requireOperationId(request.data.operationId);
  const baseRevision = requireBaseRevision(request.data.baseRevision);

  const vehicleRef = db.collection('vehicles').doc(vehicleId);
  const receiptRef = db.collection('vehicleDeleteReceipts').doc(operationId);

  return db.runTransaction(async (transaction) => {
    const [vehicleSnapshot, receiptSnapshot] = await Promise.all([
      transaction.get(vehicleRef),
      transaction.get(receiptRef),
    ]);

    if (!vehicleSnapshot.exists) {
      if (receiptSnapshot.exists && matchingReceipt(receiptSnapshot, uid, vehicleId, operationId)) {
        return { status: 'already_completed', operationId, vehicleId };
      }
      fail('not-found', 'The Vehicle is missing and has no matching delete receipt.', 'MISSING_VEHICLE');
    }

    assertOwner(vehicleSnapshot.data(), uid);
    assertReceiptAbsent(receiptSnapshot);

    const vehicle = vehicleSnapshot.data();
    const lifecycle = vehicle.lifecycle === undefined ? 'active' : vehicle.lifecycle;

    if (lifecycle === 'deleting') {
      if (vehicle.deleteOperationId === operationId) {
        return {
          status: 'already_reserved',
          operationId,
          vehicleId,
          revision: currentRevision(vehicle),
        };
      }
      fail(
        'failed-precondition',
        'The Vehicle is already reserved by another delete operation.',
        'RESERVATION_CONFLICT',
      );
    }

    if (lifecycle !== 'active') {
      fail(
        'failed-precondition',
        'The Vehicle has an unknown lifecycle state.',
        'UNKNOWN_LIFECYCLE',
      );
    }

    const revision = currentRevision(vehicle);
    if (revision === Number.MAX_SAFE_INTEGER) {
      fail('failed-precondition', 'The Vehicle revision cannot be incremented safely.', 'REVISION_EXHAUSTED');
    }

    if (vehicle.deleteOperationId !== undefined || vehicle.deleteRequestedAt !== undefined) {
      fail(
        'failed-precondition',
        'The active Vehicle contains stale delete reservation fields.',
        'INCONSISTENT_LIFECYCLE',
      );
    }

    if (revision !== baseRevision) {
      fail(
        'failed-precondition',
        'The Vehicle changed after this delete intent was captured.',
        'STALE_REVISION',
      );
    }

    transaction.update(vehicleRef, {
      lifecycle: 'deleting',
      deleteOperationId: operationId,
      deleteRequestedAt: FieldValue.serverTimestamp(),
      revision: revision + 1,
    });

    return {
      status: 'reserved',
      operationId,
      vehicleId,
      revision: revision + 1,
    };
  });
}

async function finalizeVehicleDeleteHandler(request) {
  const uid = requireAuth(request);
  requirePayload(request.data);

  const vehicleId = requireVehicleId(request.data.vehicleId);
  const operationId = requireOperationId(request.data.operationId);

  const vehicleRef = db.collection('vehicles').doc(vehicleId);
  const receiptRef = db.collection('vehicleDeleteReceipts').doc(operationId);
  const queries = childQueries(vehicleId, uid);

  return db.runTransaction(async (transaction) => {
    const [vehicleSnapshot, receiptSnapshot] = await Promise.all([
      transaction.get(vehicleRef),
      transaction.get(receiptRef),
    ]);

    if (!vehicleSnapshot.exists) {
      if (receiptSnapshot.exists && matchingReceipt(receiptSnapshot, uid, vehicleId, operationId)) {
        return { status: 'already_completed', operationId, vehicleId };
      }
      fail('not-found', 'The Vehicle is missing and has no matching delete receipt.', 'MISSING_VEHICLE');
    }

    assertOwner(vehicleSnapshot.data(), uid);
    assertReceiptAbsent(receiptSnapshot);

    const vehicle = vehicleSnapshot.data();
    if (
      vehicle.lifecycle !== 'deleting' ||
      vehicle.deleteOperationId !== operationId
    ) {
      fail(
        'failed-precondition',
        'The Vehicle is not reserved by this delete operation.',
        'RESERVATION_MISMATCH',
      );
    }

    // Keep the emptiness reads inside the same transaction as the parent delete.
    // Trusted child writers must read this parent in their own write transaction.
    const childSnapshots = await Promise.all(
      queries.map((query) => transaction.get(query)),
    );
    if (childSnapshots.some((snapshot) => !snapshot.empty)) {
      fail(
        'failed-precondition',
        'Vehicle child records remain; the parent cannot be finalized.',
        'CHILDREN_REMAIN',
      );
    }

    transaction.create(receiptRef, {
      operationId,
      userId: uid,
      vehicleId,
      completedAt: FieldValue.serverTimestamp(),
    });
    transaction.delete(vehicleRef);

    return { status: 'completed', operationId, vehicleId };
  });
}

exports.reserveVehicleDelete = onCall(reserveVehicleDeleteHandler);
exports.finalizeVehicleDelete = onCall(finalizeVehicleDeleteHandler);
