import { afterEach, describe, expect, test } from 'vitest';
import {
  inspectionChecklistStatesTable, inspectionLogsTable, syncIdentityMapTable,
  syncOutboxTable, vehiclesTable,
} from './localDb';
import {
  materializeInspectionChecklistSnapshot, materializeInspectionLogSnapshot, reconcileInspectionChecklistSnapshots, reconcileInspectionLogsSnapshot, removeInspectionLogSnapshot,
} from './inspectionSnapshotReconciliation';

describe('Inspection snapshot reconciliation', () => {
  afterEach(async () => Promise.all([
    inspectionChecklistStatesTable.clear(), inspectionLogsTable.clear(),
    syncIdentityMapTable.clear(), syncOutboxTable.clear(), vehiclesTable.clear(),
  ]));
  async function seedVehicle() {
    await vehiclesTable.add({ id: 7, userId: 'user-1', nickname: 'Car', createdAt: new Date(), updatedAt: new Date() });
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'vehicle', localId: '7', remoteId: 'vehicle-cloud',
      createdAt: new Date(), updatedAt: new Date(),
    });
  }
  const checklist = (overrides: Record<string, unknown> = {}) => ({
    id: 'user-1_vehicle-cloud',
    data: {
      userId: 'user-1', vehicleId: 'vehicle-cloud', checkedItems: { brakes: true },
      isDeleted: false, updatedAt: new Date('2026-01-01T00:00:00.000Z'), ...overrides,
    },
  });
  const log = (overrides: Record<string, unknown> = {}, id = 'log-cloud') => ({
    id, data: {
      userId: 'user-1', vehicleId: 'vehicle-cloud', vehicleName: 'Car',
      date: new Date('2026-01-02T00:00:00.000Z'), itemCount: 3, totalItems: 8, ...overrides,
    },
  });

  test('materializes checklist using local Vehicle identity and stores a revision watermark', async () => {
    await seedVehicle();
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist())).inserted).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toMatchObject({ checkedItems: { brakes: true }, userId: 'user-1' });
    expect(await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals(['user-1', 'inspectionChecklistState', 'user-1_vehicle-cloud']).first())
      .toMatchObject({ localId: '7', remoteDeleted: false, remoteRevision: new Date('2026-01-01T00:00:00.000Z').getTime() });
  });

  test('uses a legacy local-ID checklist only when no canonical remote-ID document exists', async () => {
    await seedVehicle();
    const legacy = {
      id: 'user-1_7',
      data: {
        userId: 'user-1', vehicleId: '7', checkedItems: { brakes: true },
        isDeleted: false, updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    };
    const legacyResult = await reconcileInspectionChecklistSnapshots('user-1', [legacy]);
    expect(legacyResult.inserted).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toMatchObject({ checkedItems: { brakes: true } });
    expect(await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals(['user-1', 'inspectionChecklistState', 'user-1_vehicle-cloud']).first()).toBeDefined();

    const canonicalTombstone = {
      id: 'user-1_vehicle-cloud',
      data: {
        userId: 'user-1', vehicleId: 'vehicle-cloud', checkedItems: {},
        isDeleted: true, updatedAt: new Date('2025-12-31T00:00:00.000Z'),
      },
    };
    // Canonical remote-ID documents win even when a legacy local-ID document
    // carries a later timestamp.
    const canonicalResult = await reconcileInspectionChecklistSnapshots('user-1', [legacy, canonicalTombstone]);
    expect(canonicalResult.deleted).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toBeUndefined();

    const lateLegacy = {
      ...legacy,
      data: { ...legacy.data, checkedItems: { brakes: true, lights: true }, updatedAt: new Date('2026-01-04T00:00:00.000Z') },
    };
    const ignoredLegacy = await reconcileInspectionChecklistSnapshots('user-1', [lateLegacy]);
    expect(ignoredLegacy.skippedStale).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toBeUndefined();
  });

  test('pending local checklist mutation wins over remote snapshot', async () => {
    await seedVehicle();
    await inspectionChecklistStatesTable.put({ userId: 'user-1', vehicleId: '7', checkedItems: { brakes: false }, updatedAt: new Date() });
    await syncOutboxTable.add({
      sequence: 1, operationId: 'pending-checklist', userId: 'user-1',
      entityType: 'inspectionChecklistState', localId: '7', remoteId: 'user-1_vehicle-cloud',
      operationType: 'update', payload: {}, createdAt: new Date(), status: 'pending', attemptCount: 0,
    });
    const stats = await materializeInspectionChecklistSnapshot('user-1', checklist({ updatedAt: new Date(Date.now() + 10000) }));
    expect(stats.skippedPending).toBe(1);
    expect((await inspectionChecklistStatesTable.where('vehicleId').equals('7').first())?.checkedItems).toEqual({ brakes: false });
  });

  test('auto-incremented outbox sequence is found by pending reconciliation', async () => {
    await seedVehicle();
    await inspectionLogsTable.add({
      id: 'auto-sequence-log', userId: 'user-1', vehicleId: '7', vehicleName: 'Car',
      date: new Date('2026-01-02T00:00:00.000Z'), itemCount: 1, totalItems: 2,
    });
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionLog', localId: 'auto-sequence-log',
      remoteId: 'auto-sequence-log', createdAt: new Date(), updatedAt: new Date(),
    });
    const sequence = await syncOutboxTable.add({
      operationId: 'auto-sequence-pending-log', userId: 'user-1',
      entityType: 'inspectionLog', localId: 'auto-sequence-log', remoteId: 'auto-sequence-log',
      operationType: 'create', payload: {}, createdAt: new Date(),
      status: 'pending', attemptCount: 0,
    });
    expect(sequence).toEqual(expect.any(Number));
    expect((await syncOutboxTable.where('operationId').equals('auto-sequence-pending-log').first())?.sequence).toBe(sequence);

    const stats = await reconcileInspectionLogsSnapshot('user-1', []);
    expect(stats.skippedPending).toBe(1);
    expect(await inspectionLogsTable.get('auto-sequence-log')).toBeDefined();
    const identity = await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionLog', 'auto-sequence-log']).first();
    expect(identity).toMatchObject({
      userId: 'user-1',
      entityType: 'inspectionLog',
      localId: 'auto-sequence-log',
      remoteId: 'auto-sequence-log',
    });
    // remoteDeleted is optional; an absent value is an active mapping too.
    expect(identity?.remoteDeleted).not.toBe(true);
  });

  test('checklist tombstone prevents older snapshot resurrection', async () => {
    await seedVehicle();
    await materializeInspectionChecklistSnapshot('user-1', checklist({
      isDeleted: true, checkedItems: {}, updatedAt: new Date('2026-01-03T00:00:00.000Z'),
    }));
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist({
      updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    }))).skippedStale).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toBeUndefined();
  });

  test('local tombstone watermark blocks intermediate snapshots but accepts a newer server tombstone', async () => {
    await seedVehicle();
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionChecklistState', localId: '7',
      remoteId: 'user-1_vehicle-cloud', remoteDeleted: true,
      remoteRevision: 1_000,
      createdAt: new Date(500), updatedAt: new Date(3_000),
    });

    // This snapshot is newer than the last server revision, but older than
    // the local delete intent. It must not resurrect the checklist.
    const intermediate = await materializeInspectionChecklistSnapshot('user-1', checklist({
      updatedAt: new Date(2_000),
    }));
    expect(intermediate.skippedStale).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toBeUndefined();

    // The server's acknowledged delete carries a timestamp newer than the
    // local tombstone watermark and must still be materialized.
    const acknowledgedDelete = await materializeInspectionChecklistSnapshot('user-1', checklist({
      checkedItems: {},
      isDeleted: true,
      updatedAt: new Date(4_000),
    }));
    expect(acknowledgedDelete.skippedStale).toBe(0);
    expect(await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals(['user-1', 'inspectionChecklistState', 'user-1_vehicle-cloud']).first())
      .toMatchObject({ remoteDeleted: true, remoteRevision: 4_000 });
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toBeUndefined();
  });

  test('a newer deliberate local upsert can pass a prior local checklist tombstone', async () => {
    await seedVehicle();
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionChecklistState', localId: '7',
      remoteId: 'user-1_vehicle-cloud', remoteDeleted: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    const stale = await materializeInspectionChecklistSnapshot('user-1', checklist({
      updatedAt: new Date('2026-01-01T12:00:00.000Z'),
    }));
    expect(stale.skippedStale).toBe(1);
    const newer = await materializeInspectionChecklistSnapshot('user-1', checklist({
      updatedAt: new Date('2026-01-03T00:00:00.000Z'),
    }));
    expect(newer.inserted).toBe(1);
    expect(await inspectionChecklistStatesTable.where('vehicleId').equals('7').first()).toMatchObject({ checkedItems: { brakes: true } });
    expect(await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals(['user-1', 'inspectionChecklistState', 'user-1_vehicle-cloud']).first())
      .toMatchObject({ remoteDeleted: false });
  });

  test('does not materialize checklist or log snapshots after Vehicle deletion', async () => {
    await seedVehicle();
    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user-1', 'vehicle', 'vehicle-cloud'])
      .modify({ remoteDeleted: true });
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist())).skippedUnmapped).toBe(1);
    expect((await materializeInspectionLogSnapshot('user-1', log())).skippedUnmapped).toBe(1);
    expect(await inspectionChecklistStatesTable.toArray()).toHaveLength(0);
    expect(await inspectionLogsTable.toArray()).toHaveLength(0);

    await syncIdentityMapTable
      .where('[userId+entityType+remoteId]')
      .equals(['user-1', 'vehicle', 'vehicle-cloud'])
      .modify({ remoteDeleted: false });
    await vehiclesTable.update(7, { lifecycle: 'deleting' });
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist())).skippedUnmapped).toBe(1);
    expect((await materializeInspectionLogSnapshot('user-1', log())).skippedUnmapped).toBe(1);
    expect(await inspectionChecklistStatesTable.toArray()).toHaveLength(0);
    expect(await inspectionLogsTable.toArray()).toHaveLength(0);
  });

  test('rejects foreign, malformed and unmapped checklist snapshots', async () => {
    await seedVehicle();
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist({ userId: 'other' }))).skippedInvalid).toBe(1);
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist({ checkedItems: { brakes: 'yes' } }))).skippedInvalid).toBe(1);
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist({ vehicleId: 'missing' }))).skippedInvalid).toBe(1);
    await syncIdentityMapTable.clear();
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist())).skippedUnmapped).toBe(1);
  });

  test('validates checklist date, account, Vehicle identity and existing row ownership', async () => {
    await seedVehicle();
    await expect(materializeInspectionChecklistSnapshot('', checklist())).rejects.toThrow();
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist({
      updatedAt: 'not-a-date',
    }))).skippedInvalid).toBe(1);

    const timestampLike = { toDate: () => new Date('2026-01-05T00:00:00.000Z') };
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist({
      updatedAt: timestampLike,
    }))).inserted).toBe(1);

    await inspectionChecklistStatesTable.where('vehicleId').equals('7').modify({ userId: 'other' });
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist({
      updatedAt: new Date('2026-01-06T00:00:00.000Z'),
    }))).skippedInvalid).toBe(1);
  });

  test('rejects conflicting checklist identity mappings and invalid local Vehicle keys', async () => {
    await seedVehicle();
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionChecklistState', localId: '8',
      remoteId: 'user-1_vehicle-cloud', createdAt: new Date(), updatedAt: new Date(),
    });
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist())).skippedInvalid).toBe(1);

    await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionChecklistState', '8']).delete();
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionChecklistState', localId: '7',
      remoteId: 'legacy-wrong-id', createdAt: new Date(), updatedAt: new Date(),
    });
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist())).skippedInvalid).toBe(1);

    await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals(['user-1', 'inspectionChecklistState', '7']).delete();
    const vehicleIdentity = await syncIdentityMapTable.where('[userId+entityType+localId]')
      .equals(['user-1', 'vehicle', '7']).first();
    await syncIdentityMapTable.update(vehicleIdentity!.id!, { localId: '07' });
    expect((await materializeInspectionChecklistSnapshot('user-1', checklist())).skippedInvalid).toBe(1);
  });

  test('updates an existing log identity and tombstones it when absent from a complete snapshot', async () => {
    await seedVehicle();
    const identityId = await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionLog', localId: 'log-cloud',
      remoteId: 'log-cloud', remoteDeleted: false,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await inspectionLogsTable.put({
      id: 'log-cloud', userId: 'user-1', vehicleId: '7', vehicleName: 'Vehicle',
      date: new Date('2026-01-01T00:00:00.000Z'), itemCount: 2, totalItems: 4,
    });

    const activeRevision = new Date('2026-01-02T00:00:00.000Z');
    expect((await materializeInspectionLogSnapshot('user-1', log({
      date: activeRevision,
      updatedAt: activeRevision,
      itemCount: 3,
    }))).updated).toBe(1);
    const refreshedIdentity = await syncIdentityMapTable.get(identityId);
    expect(refreshedIdentity?.remoteDeleted).toBe(false);

    expect((await reconcileInspectionLogsSnapshot('user-1', [])).deleted).toBe(1);
    expect(await syncIdentityMapTable.get(identityId)).toMatchObject({
      remoteDeleted: true,
      remoteDeletedSource: 'snapshot-absence',
      remoteRevision: activeRevision.getTime(),
    });
    expect(await inspectionLogsTable.get('log-cloud')).toBeUndefined();

    // An older tab may have applied an absence snapshot after another tab
    // materialized this still-existing log. The absence-derived tombstone keeps
    // its previous active revision but is distinguishable from a remote delete,
    // so the next authoritative active snapshot repairs it.
    const repaired = await reconcileInspectionLogsSnapshot('user-1', [log({
      updatedAt: activeRevision,
    })]);
    expect(repaired.inserted).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toBeDefined();
    expect(await syncIdentityMapTable.get(identityId)).toMatchObject({
      remoteDeleted: false,
      remoteRevision: activeRevision.getTime(),
    });
  });

  test('remote tombstones and legacy unknown-provenance tombstones are terminal across tabs', async () => {
    await seedVehicle();
    const createdAt = new Date('2026-01-02T00:00:00.000Z');
    const deletedAt = new Date('2026-01-03T00:00:00.000Z');
    expect((await materializeInspectionLogSnapshot('user-1', log({ updatedAt: createdAt }))).inserted).toBe(1);

    // Remote tombstones intentionally retain only owner, parent, deletion
    // marker, server revision and operation receipt fields.
    const deleted = await materializeInspectionLogSnapshot('user-1', {
      id: 'log-cloud',
      data: {
        userId: 'user-1',
        vehicleId: 'vehicle-cloud',
        isDeleted: true,
        updatedAt: deletedAt,
        lastMutationOperationId: 'delete-op',
      },
    });
    expect(deleted.deleted).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toBeUndefined();

    const identityLookup = syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals(['user-1', 'inspectionLog', 'log-cloud']);
    expect(await identityLookup.first()).toMatchObject({
      remoteDeleted: true,
      remoteDeletedSource: 'remote-tombstone',
      remoteRevision: deletedAt.getTime(),
    });

    const staleTabSnapshot = await materializeInspectionLogSnapshot('user-1', log({
      updatedAt: createdAt,
    }));
    expect(staleTabSnapshot.skippedStale).toBe(1);

    const higherRevisionSnapshot = await materializeInspectionLogSnapshot('user-1', log({
      updatedAt: new Date('2026-01-04T00:00:00.000Z'),
    }));
    expect(higherRevisionSnapshot.skippedStale).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toBeUndefined();

    // Older identity rows may have remoteDeleted without provenance. They also
    // fail closed rather than allowing a later active snapshot to revive the ID.
    await identityLookup.modify({ remoteDeletedSource: undefined });
    const unknownProvenanceSnapshot = await materializeInspectionLogSnapshot('user-1', log({
      updatedAt: new Date('2026-01-05T00:00:00.000Z'),
    }));
    expect(unknownProvenanceSnapshot.skippedStale).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toBeUndefined();
  });

  test('reconciles valid logs, normalizes legacy local Vehicle references and accepts Firestore dates', async () => {
    await seedVehicle();
    const inserted = await reconcileInspectionLogsSnapshot('user-1', [
      log({ vehicleId: '7', date: '2026-01-02T00:00:00.000Z' }),
    ]);
    expect(inserted.inserted).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toMatchObject({ vehicleId: '7' });

    const updated = await reconcileInspectionLogsSnapshot('user-1', [
      log({
        vehicleName: 'Updated',
        vehicleId: '7',
        date: { toDate: () => new Date('2026-01-03T00:00:00.000Z') },
        itemCount: 4,
      }),
    ]);
    expect(updated.updated).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toMatchObject({
      vehicleName: 'Updated', itemCount: 4, vehicleId: '7',
    });
  });

  test('does not overwrite an Inspection log row owned by another account', async () => {
    await seedVehicle();
    await inspectionLogsTable.put({
      id: 'log-cloud', userId: 'other', vehicleId: '7', vehicleName: 'Foreign',
      date: new Date('2026-01-01T00:00:00.000Z'), itemCount: 1, totalItems: 2,
    });
    expect((await materializeInspectionLogSnapshot('user-1', log())).skippedInvalid).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toMatchObject({ userId: 'other', vehicleName: 'Foreign' });
  });

  test('does not delete another account row during full Inspection log reconciliation', async () => {
    await seedVehicle();
    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionLog', localId: 'foreign-log',
      remoteId: 'foreign-log', remoteDeleted: false,
      createdAt: new Date(), updatedAt: new Date(),
    });
    await inspectionLogsTable.put({
      id: 'foreign-log', userId: 'other', vehicleId: '7', vehicleName: 'Foreign',
      date: new Date('2026-01-01T00:00:00.000Z'), itemCount: 1, totalItems: 2,
    });
    const result = await reconcileInspectionLogsSnapshot('user-1', []);
    expect(result.skippedInvalid).toBe(1);
    expect(await inspectionLogsTable.get('foreign-log')).toMatchObject({ userId: 'other' });
  });

  test('rejects invalid log counts, identity conflicts and invalid account arguments', async () => {
    await seedVehicle();
    await expect(materializeInspectionLogSnapshot('', log())).rejects.toThrow();
    expect((await materializeInspectionLogSnapshot('user-1', log({ itemCount: -1 }))).skippedInvalid).toBe(1);
    expect((await materializeInspectionLogSnapshot('user-1', log({ totalItems: 2 }))).skippedInvalid).toBe(1);
    expect((await materializeInspectionLogSnapshot('user-1', log({ date: 'invalid' }))).skippedInvalid).toBe(1);

    await syncIdentityMapTable.add({
      userId: 'user-1', entityType: 'inspectionLog', localId: 'different-local-id',
      remoteId: 'log-cloud', createdAt: new Date(), updatedAt: new Date(),
    });
    expect((await materializeInspectionLogSnapshot('user-1', log())).skippedInvalid).toBe(1);
    await expect(reconcileInspectionLogsSnapshot('', [])).rejects.toThrow();
    await expect(removeInspectionLogSnapshot('', 'log-cloud')).rejects.toThrow();
  });

  test('materializes Inspection logs using local Vehicle identity', async () => {
    await seedVehicle();
    expect((await materializeInspectionLogSnapshot('user-1', log())).inserted).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toMatchObject({ userId: 'user-1', vehicleId: '7', itemCount: 3 });
    expect(await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals(['user-1', 'inspectionLog', 'log-cloud']).first())
      .toMatchObject({ localId: 'log-cloud', remoteId: 'log-cloud' });
  });

  test('does not overwrite Inspection logs with pending local operations', async () => {
    await seedVehicle();
    await inspectionLogsTable.put({
      id: 'log-cloud', userId: 'user-1', vehicleId: '7', vehicleName: 'Local',
      date: new Date(), itemCount: 1, totalItems: 8,
    });
    await syncOutboxTable.add({
      sequence: 2, operationId: 'pending-log', userId: 'user-1', entityType: 'inspectionLog',
      localId: 'log-cloud', remoteId: 'log-cloud', operationType: 'update', payload: {},
      createdAt: new Date(), status: 'pending', attemptCount: 0,
    });
    expect((await materializeInspectionLogSnapshot('user-1', log({ vehicleName: 'Cloud' }))).skippedPending).toBe(1);
    expect((await inspectionLogsTable.get('log-cloud'))?.vehicleName).toBe('Local');
  });

  test('an explicit remote-removal tombstone blocks stale active snapshots and preserves pending intent', async () => {
    await seedVehicle();
    await materializeInspectionLogSnapshot('user-1', log());
    expect((await removeInspectionLogSnapshot('user-1', 'log-cloud')).deleted).toBe(1);
    expect(await inspectionLogsTable.get('log-cloud')).toBeUndefined();
    expect((await materializeInspectionLogSnapshot('user-1', log({
      updatedAt: new Date('2026-01-03T00:00:00.000Z'),
    }))).skippedStale).toBe(1);
    await materializeInspectionLogSnapshot('user-1', log({}, 'pending-log'));
    await syncOutboxTable.add({
      sequence: 3, operationId: 'pending-delete', userId: 'user-1', entityType: 'inspectionLog',
      localId: 'pending-log', remoteId: 'pending-log', operationType: 'delete', payload: {},
      createdAt: new Date(), status: 'pending', attemptCount: 0,
    });
    expect((await removeInspectionLogSnapshot('user-1', 'pending-log')).skippedPending).toBe(1);
    expect(await inspectionLogsTable.get('pending-log')).toBeDefined();
  });

  test('removes cloud-mapped logs absent from a full server snapshot but preserves pending and local-only rows', async () => {
    await seedVehicle();
    await materializeInspectionLogSnapshot('user-1', log({}, 'deleted-remotely'));
    await materializeInspectionLogSnapshot('user-1', log({}, 'pending-local'));
    await inspectionLogsTable.put({
      id: 'legacy-local-only', userId: 'user-1', vehicleId: '7', vehicleName: 'Legacy',
      date: new Date(), itemCount: 1, totalItems: 2,
    });
    await syncOutboxTable.add({
      sequence: 4, operationId: 'pending-cloud-delete', userId: 'user-1', entityType: 'inspectionLog',
      localId: 'pending-local', remoteId: 'pending-local', operationType: 'delete', payload: {},
      createdAt: new Date(), status: 'pending', attemptCount: 0,
    });
    const stats = await reconcileInspectionLogsSnapshot('user-1', []);
    expect(stats.deleted).toBe(1);
    expect(stats.skippedPending).toBe(1);
    expect(await inspectionLogsTable.get('deleted-remotely')).toBeUndefined();
    expect(await inspectionLogsTable.get('pending-local')).toBeDefined();
    expect(await inspectionLogsTable.get('legacy-local-only')).toBeDefined();
    expect(await syncIdentityMapTable.where('[userId+entityType+remoteId]')
      .equals(['user-1', 'inspectionLog', 'deleted-remotely']).first())
      .toMatchObject({ remoteDeleted: true });
  });

  test('a malformed document still counts as observed and cannot cause absence deletion', async () => {
    await seedVehicle();
    await materializeInspectionLogSnapshot('user-1', log());
    const stats = await reconcileInspectionLogsSnapshot('user-1', [
      log({ date: 'not-a-date' }),
    ]);
    expect(stats.skippedInvalid).toBe(1);
    expect(stats.deleted).toBe(0);
    expect(await inspectionLogsTable.get('log-cloud')).toBeDefined();
  });

  test('rejects cross-account logs and unmapped parent vehicles', async () => {
    await seedVehicle();
    expect((await materializeInspectionLogSnapshot('user-1', log({ userId: 'other' }))).skippedInvalid).toBe(1);
    expect((await materializeInspectionLogSnapshot('user-1', log({ vehicleId: 'missing' }))).skippedUnmapped).toBe(1);
  });
});
