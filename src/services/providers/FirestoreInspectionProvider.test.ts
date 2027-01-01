import { beforeEach, describe, expect, test, vi } from 'vitest';

const mockLocalDb = vi.hoisted(() => ({
  transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => Promise<void>) => callback()),
}));
const mockChecklistTable = vi.hoisted(() => ({
  put: vi.fn().mockResolvedValue(undefined),
  delete: vi.fn().mockResolvedValue(undefined),
}));
const mockIdentityTable = vi.hoisted(() => ({
  where: vi.fn((index: string) => ({
    equals: vi.fn((keys: string[]) => ({
      first: vi.fn().mockResolvedValue(
        index === '[userId+entityType+remoteId]'
          ? { id: 7, localId: '42', remoteId: keys[2] }
          : undefined,
      ),
    })),
  })),
  add: vi.fn().mockResolvedValue(1),
  update: vi.fn().mockResolvedValue(1),
}));

const mockOnSnapshot = vi.hoisted(() => vi.fn());
const mockSetDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockUpdateDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockDoc = vi.hoisted(() => vi.fn((...args: unknown[]) => ({ args })));
const mockCollection = vi.hoisted(() => vi.fn((..._args: unknown[]) => 'collection-ref'));
const mockQuery = vi.hoisted(() => vi.fn((..._args: unknown[]) => 'query-ref'));
const mockWhere = vi.hoisted(() => vi.fn((..._args: unknown[]) => 'where-constraint'));
const mockOrderBy = vi.hoisted(() => vi.fn((..._args: unknown[]) => 'order-constraint'));

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  serverTimestamp: () => 'server-timestamp',
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  doc: (...args: unknown[]) => mockDoc(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  orderBy: (...args: unknown[]) => mockOrderBy(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  Timestamp: {
    now: () => 'server-now',
    fromDate: (date: Date) => ({ toDate: () => date }),
  },
  where: (...args: unknown[]) => mockWhere(...args),
}));

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('../localDb', () => ({
  default: mockLocalDb,
  inspectionChecklistStatesTable: mockChecklistTable,
  syncIdentityMapTable: mockIdentityTable,
}));
vi.mock('../../utils/cleanData', () => ({ cleanData: (value: unknown) => value }));

import { FirestoreInspectionProvider } from './FirestoreInspectionProvider';

describe('FirestoreInspectionProvider', () => {
  let provider: FirestoreInspectionProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    provider = new FirestoreInspectionProvider('user-1');
  });

  test('requires an account ID', () => {
    expect(() => new FirestoreInspectionProvider('')).toThrow(
      'FirestoreInspectionProvider requires a user ID.',
    );
  });

  test('maps a checklist snapshot and returns its unsubscribe function', async () => {
    const updatedAt = new Date('2026-01-01T00:00:00Z');
    const unsubscribe = vi.fn();
    mockOnSnapshot.mockImplementation((_ref, next) => {
      next({
        id: 'user-1_vehicle-1',
        exists: () => true,
        data: () => ({ vehicleId: 'vehicle-1', checkedItems: { brakes: true }, updatedAt: { toDate: () => updatedAt } }),
      });
      return unsubscribe;
    });

    const onUpdate = vi.fn();
    const stop = provider.getChecklistState('vehicle-1', onUpdate);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(typeof stop).toBe('function');
    expect(mockDoc).toHaveBeenCalledWith({}, 'inspectionChecklistStates', 'user-1_vehicle-1');
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
      id: 'user-1_vehicle-1',
      vehicleId: '42',
      checkedItems: { brakes: true },
      updatedAt,
    }));
    stop();
    expect(unsubscribe).toHaveBeenCalled();
  });

  test('hides a remote checklist tombstone from subscribers', async () => {
    mockOnSnapshot.mockImplementationOnce((_ref, next) => {
      next({
        exists: () => true,
        data: () => ({ isDeleted: true, vehicleId: 'vehicle-1' }),
      });
      return vi.fn();
    });
    const onUpdate = vi.fn();
    provider.getChecklistState('vehicle-1', onUpdate);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledWith(null));
  });

  test('emits null when checklist state is missing or observation fails', async () => {
    mockOnSnapshot.mockImplementationOnce((_ref, next) => {
      next({ exists: () => false });
      return vi.fn();
    });
    const onMissing = vi.fn();
    provider.getChecklistState('vehicle-1', onMissing);
    await vi.waitFor(() => expect(onMissing).toHaveBeenCalledWith(null));

    mockOnSnapshot.mockImplementationOnce((_ref, _next, error) => {
      error(new Error('offline'));
      return vi.fn();
    });
    const onError = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    provider.getChecklistState('vehicle-1', onError);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(null));
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  test('saves and clears a checklist state using the account-scoped document ID', async () => {
    await provider.saveChecklistState('vehicle-1', { lights: true });
    expect(mockSetDoc).toHaveBeenCalledWith(
      { args: [{}, 'inspectionChecklistStates', 'user-1_vehicle-1'] },
      expect.objectContaining({
        userId: 'user-1',
        vehicleId: 'vehicle-1',
        checkedItems: { lights: true },
        isDeleted: false,
        updatedAt: { toDate: expect.any(Function) },
      }),
      { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt'] },
    );

    expect(mockChecklistTable.put).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1', vehicleId: '42', checkedItems: { lights: true }, updatedAt: expect.any(Date),
    }));
    expect(mockIdentityTable.add).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1', entityType: 'inspectionChecklistState', localId: '42',
      remoteId: 'user-1_vehicle-1',
    }));

    await provider.clearChecklistState('vehicle-1');
    expect(mockSetDoc).toHaveBeenLastCalledWith(
      { args: [{}, 'inspectionChecklistStates', 'user-1_vehicle-1'] },
      expect.objectContaining({
        userId: 'user-1',
        vehicleId: 'vehicle-1',
        checkedItems: {},
        isDeleted: true,
        updatedAt: { toDate: expect.any(Function) },
      }),
      { mergeFields: ['userId', 'vehicleId', 'checkedItems', 'isDeleted', 'updatedAt'] },
    );
    expect(mockChecklistTable.delete).toHaveBeenCalledWith('42');
    expect(mockUpdateDoc).not.toHaveBeenCalled();
  });

  test('maps inspection logs and handles listener errors', async () => {
    const date = new Date('2026-02-03T00:00:00Z');
    const unsubscribe = vi.fn();
    mockOnSnapshot.mockImplementationOnce((_query, next) => {
      next({
        docs: [{
          id: 'log-1',
          data: () => ({ vehicleId: 'vehicle-1', vehicleName: 'Car', date: { toDate: () => date }, itemCount: 2, totalItems: 5 }),
        }],
      });
      return unsubscribe;
    });
    const onUpdate = vi.fn();
    expect(provider.getInspectionLogs(onUpdate)).toBe(unsubscribe);
    expect(mockWhere).toHaveBeenCalledWith('userId', '==', 'user-1');
    expect(mockOrderBy).toHaveBeenCalledWith('date', 'desc');
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(onUpdate).toHaveBeenCalledWith([expect.objectContaining({
      id: 'log-1',
      date,
      vehicleName: 'Car',
    })]);

    mockOnSnapshot.mockImplementationOnce((_query, _next, error) => {
      error(new Error('offline'));
      return vi.fn();
    });
    const onError = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    provider.getInspectionLogs(onError);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith([]));
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  test('writes an inspection log with a stable document ID and converted date', async () => {
    const date = new Date('2026-03-04T00:00:00Z');
    await provider.addInspectionLog({
      id: 'log-1',
      vehicleId: 'vehicle-1',
      vehicleName: 'Car',
      date,
      itemCount: 3,
      totalItems: 8,
    });

    expect(mockDoc).toHaveBeenCalledWith({}, 'inspectionLogs', 'log-1');
    expect(mockSetDoc).toHaveBeenCalledWith(
      { args: [{}, 'inspectionLogs', 'log-1'] },
      expect.objectContaining({
        id: 'log-1',
        userId: 'user-1',
        date: { toDate: expect.any(Function) },
        isDeleted: false,
        updatedAt: 'server-timestamp',
        createOperationId: expect.any(String),
        lastMutationOperationId: expect.any(String),
      }),
    );
    const written = mockSetDoc.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(written.lastMutationOperationId).toBe(written.createOperationId);
    expect(mockUpdateDoc).not.toHaveBeenCalled();
  });

  test('deletes an inspection log with a server-timestamped tombstone', async () => {
    await provider.deleteInspectionLog('log-1');
    expect(mockUpdateDoc).toHaveBeenCalledWith(
      { args: [{}, 'inspectionLogs', 'log-1'] },
      expect.objectContaining({
        isDeleted: true,
        updatedAt: 'server-timestamp',
        lastMutationOperationId: expect.any(String),
      }),
    );
  });
});
