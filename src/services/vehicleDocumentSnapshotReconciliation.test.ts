import { afterEach, describe, expect, test } from 'vitest';
import {
  syncIdentityMapTable,
  syncOutboxTable,
  vehicleDocumentsTable,
  vehiclesTable,
} from './localDb';
import { reconcileVehicleDocumentSnapshots } from './vehicleDocumentSnapshotReconciliation';

const userId = 'vehicle-document-owner';
const createdAt = new Date('2026-01-01T00:00:00.000Z');
const updatedAt = new Date('2026-01-02T00:00:00.000Z');

async function seedVehicle() {
  const localId = await vehiclesTable.add({
    userId,
    nickname: 'Snapshot test car',
    createdAt,
    updatedAt,
  });
  await syncIdentityMapTable.add({
    userId,
    entityType: 'vehicle',
    localId: String(localId),
    remoteId: 'vehicle-remote-id',
    createdAt,
    updatedAt,
  });
  return localId;
}

function snapshot(overrides: Record<string, unknown> = {}, id = 'document-remote-id') {
  return {
    id,
    data: {
      userId,
      vehicleId: 'vehicle-remote-id',
      type: 'insurance',
      title: 'Insurance policy',
      expiryDate: new Date('2027-01-01T00:00:00.000Z'),
      createdAt,
      updatedAt,
      ...overrides,
    },
  };
}

afterEach(async () => {
  await Promise.all([
    syncIdentityMapTable.clear(),
    syncOutboxTable.clear(),
    vehicleDocumentsTable.clear(),
    vehiclesTable.clear(),
  ]);
});

describe('Vehicle Document snapshot reconciliation', () => {
  test('materializes owner-scoped cloud documents using the local Vehicle identity', async () => {
    const vehicleId = await seedVehicle();

    const result = await reconcileVehicleDocumentSnapshots(userId, [snapshot({ revision: 4 })]);

    const row = await vehicleDocumentsTable.get('document-remote-id');
    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicleDocument', 'document-remote-id'])
      .first();

    expect(result.inserted).toBe(1);
    expect(row).toMatchObject({
      id: 'document-remote-id',
      userId,
      vehicleId: String(vehicleId),
      title: 'Insurance policy',
    });
    expect(identity?.localId).toBe('document-remote-id');
    expect(identity?.remoteRevision).toBe(4);
  });

  test('does not overwrite an unrelated legacy local row on a remote-ID collision', async () => {
    const vehicleId = await seedVehicle();
    await vehicleDocumentsTable.add({
      id: 'document-remote-id',
      userId,
      vehicleId: String(vehicleId),
      type: 'registration',
      title: 'Different local document',
      expiryDate: new Date('2028-01-01T00:00:00.000Z'),
      createdAt,
      updatedAt,
    });

    const result = await reconcileVehicleDocumentSnapshots(userId, [snapshot()]);

    expect(result.skippedInvalid).toBe(1);
    expect((await vehicleDocumentsTable.get('document-remote-id'))?.title)
      .toBe('Different local document');
    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicleDocument', 'document-remote-id'])
      .first()).toBeUndefined();
  });

  test('does not overwrite local intent while an outbox operation is pending', async () => {
    const vehicleId = await seedVehicle();
    await vehicleDocumentsTable.add({
      id: 'document-local-id',
      userId,
      vehicleId: String(vehicleId),
      type: 'insurance',
      title: 'Local pending title',
      expiryDate: new Date('2027-01-01T00:00:00.000Z'),
      createdAt,
      updatedAt,
    });
    await syncIdentityMapTable.add({
      userId,
      entityType: 'vehicleDocument',
      localId: 'document-local-id',
      remoteId: 'document-remote-id',
      createdAt,
      updatedAt,
    });
    await syncOutboxTable.add({
      operationId: 'pending-document-update',
      userId,
      entityType: 'vehicleDocument',
      localId: 'document-local-id',
      remoteId: 'document-remote-id',
      operationType: 'update',
      payload: { title: 'Local pending title' },
      createdAt: updatedAt,
      status: 'pending',
      attemptCount: 0,
    });

    const result = await reconcileVehicleDocumentSnapshots(userId, [
      snapshot({ title: 'Stale cloud title' }),
    ]);

    expect(result.skippedPending).toBe(1);
    expect((await vehicleDocumentsTable.get('document-local-id'))?.title).toBe('Local pending title');
  });

  test('superseded outbox operations do not block cloud updates or complete-snapshot deletions', async () => {
    const vehicleId = await seedVehicle();
    await vehicleDocumentsTable.add({
      id: 'document-local-id',
      userId,
      vehicleId: String(vehicleId),
      type: 'insurance',
      title: 'Old local title',
      expiryDate: new Date('2027-01-01T00:00:00.000Z'),
      createdAt,
      updatedAt,
    });
    await syncIdentityMapTable.add({
      userId,
      entityType: 'vehicleDocument',
      localId: 'document-local-id',
      remoteId: 'document-remote-id',
      remoteRevision: 1,
      createdAt,
      updatedAt,
    });
    await syncOutboxTable.add({
      operationId: 'superseded-document-update',
      userId,
      entityType: 'vehicleDocument',
      localId: 'document-local-id',
      remoteId: 'document-remote-id',
      operationType: 'update',
      payload: { title: 'Superseded local title' },
      createdAt: updatedAt,
      status: 'superseded',
      supersededByOperationId: 'replacement-document-update',
      attemptCount: 0,
    });

    const updated = await reconcileVehicleDocumentSnapshots(userId, [
      snapshot({ title: 'Authoritative cloud title', revision: 2 }),
    ]);
    expect(updated.updated).toBe(1);
    expect((await vehicleDocumentsTable.get('document-local-id'))?.title)
      .toBe('Authoritative cloud title');

    const absent = await reconcileVehicleDocumentSnapshots(userId, []);
    const tombstone = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicleDocument', 'document-remote-id'])
      .first();
    expect(absent.deleted).toBe(1);
    expect(await vehicleDocumentsTable.get('document-local-id')).toBeUndefined();
    expect(tombstone).toMatchObject({
      remoteDeleted: true,
      remoteDeletedSource: 'snapshot-absence',
      remoteRevision: 2,
    });

    const repaired = await reconcileVehicleDocumentSnapshots(userId, [
      snapshot({ title: 'Authoritative cloud title', revision: 2 }),
    ]);
    const active = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicleDocument', 'document-remote-id'])
      .first();
    expect(repaired.skippedStale).toBe(0);
    expect(repaired.inserted).toBe(1);
    expect((await vehicleDocumentsTable.get('document-local-id'))?.title)
      .toBe('Authoritative cloud title');
    expect(active?.remoteDeleted).toBe(false);
    expect(active?.remoteDeletedSource).toBeUndefined();
  });

  test('applies remote tombstones and refuses stale active snapshots afterward', async () => {
    const vehicleId = await seedVehicle();
    await reconcileVehicleDocumentSnapshots(userId, [snapshot({ revision: 1 })]);
    const tombstoneAt = new Date('2026-02-01T00:00:00.000Z');

    const deleted = await reconcileVehicleDocumentSnapshots(userId, [
      snapshot({ revision: 2, isDeleted: true, updatedAt: tombstoneAt }),
    ]);
    const stale = await reconcileVehicleDocumentSnapshots(userId, [
      snapshot({ revision: 1, updatedAt }),
    ]);

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicleDocument', 'document-remote-id'])
      .first();
    expect(deleted.deleted).toBe(1);
    expect(stale.skippedStale).toBe(1);
    expect(await vehicleDocumentsTable.get('document-remote-id')).toBeUndefined();
    expect(identity?.remoteDeleted).toBe(true);
    expect(identity?.remoteDeletedSource).toBe('remote-tombstone');
    expect(identity?.remoteRevision).toBe(2);
    expect(vehicleId).toBeGreaterThan(0);
  });

  test('treats absence from a complete server snapshot as a remote deletion', async () => {
    await seedVehicle();
    await reconcileVehicleDocumentSnapshots(userId, [snapshot()]);

    const result = await reconcileVehicleDocumentSnapshots(userId, []);

    const identity = await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicleDocument', 'document-remote-id'])
      .first();
    expect(result.deleted).toBe(1);
    expect(identity?.remoteDeleted).toBe(true);
    expect(await vehicleDocumentsTable.get('document-remote-id')).toBeUndefined();
  });

  test('does not materialize a Vehicle Document when its Vehicle identity is tombstoned', async () => {
    await seedVehicle();
    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicle', 'vehicle-remote-id'])
      .modify({ remoteDeleted: true });

    const result = await reconcileVehicleDocumentSnapshots(userId, [snapshot()]);

    expect(result.skippedUnmapped).toBe(1);
    expect(await vehicleDocumentsTable.get('document-remote-id')).toBeUndefined();
    expect(await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals([userId, 'vehicleDocument', 'document-remote-id'])
      .first()).toBeUndefined();
  });

  test('rejects foreign owners and documents whose Vehicle identity is unmapped', async () => {
    await seedVehicle();

    const result = await reconcileVehicleDocumentSnapshots(userId, [
      snapshot({ userId: 'another-account' }, 'foreign-document'),
      snapshot({ vehicleId: 'unknown-vehicle' }, 'orphan-document'),
    ]);

    expect(result.skippedInvalid).toBe(1);
    expect(result.skippedUnmapped).toBe(1);
    expect(await vehicleDocumentsTable.toArray()).toHaveLength(0);
  });
});
