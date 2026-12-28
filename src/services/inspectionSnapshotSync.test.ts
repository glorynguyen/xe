import { beforeEach, describe, expect, test, vi } from 'vitest';

const mockOnSnapshot = vi.hoisted(() => vi.fn());
const mockCollection = vi.hoisted(() => vi.fn((...args: unknown[]) => ({ collection: args })));
const mockQuery = vi.hoisted(() => vi.fn((...args: unknown[]) => ({ query: args })));
const mockWhere = vi.hoisted(() => vi.fn((...args: unknown[]) => ({ where: args })));
const mockOrderBy = vi.hoisted(() => vi.fn((...args: unknown[]) => ({ orderBy: args })));
const mockChecklist = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const mockReconcileLogs = vi.hoisted(() => vi.fn().mockResolvedValue({}));

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  orderBy: (...args: unknown[]) => mockOrderBy(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  where: (...args: unknown[]) => mockWhere(...args),
}));
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('./inspectionSnapshotReconciliation', () => ({
  materializeInspectionChecklistSnapshot: (...args: unknown[]) => mockChecklist(...args),
  reconcileInspectionLogsSnapshot: (...args: unknown[]) => mockReconcileLogs(...args),
}));

import { subscribeInspectionSnapshots } from './inspectionSnapshotSync';

describe('Inspection snapshot subscriptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOnSnapshot.mockImplementation(() => vi.fn());
  });

  test('subscribes to both owner-scoped collections and unsubscribes both', () => {
    const stopChecklist = vi.fn();
    const stopLogs = vi.fn();
    mockOnSnapshot.mockReturnValueOnce(stopChecklist).mockReturnValueOnce(stopLogs);
    const stop = subscribeInspectionSnapshots('user-1');
    expect(mockWhere).toHaveBeenCalledWith('userId', '==', 'user-1');
    expect(mockOrderBy).toHaveBeenCalledWith('date', 'desc');
    stop();
    expect(stopChecklist).toHaveBeenCalledOnce();
    expect(stopLogs).toHaveBeenCalledOnce();
  });

  test('ignores cache-only snapshots and materializes server documents', async () => {
    type MockSnapshot = {
      metadata: { fromCache: boolean };
      docs: Array<{ id: string; data: () => Record<string, unknown> }>;
      docChanges: () => Array<{ type: string; doc: { id: string; data: () => Record<string, unknown> } }>;
    };
    const callbacks: Array<(snapshot: MockSnapshot) => void> = [];
    mockOnSnapshot.mockImplementation((_query: unknown, _options: unknown, next: (snapshot: MockSnapshot) => void) => {
      callbacks.push(next);
      return vi.fn();
    });
    const stop = subscribeInspectionSnapshots('user-1');
    const document = { id: 'user-1_vehicle-1', data: () => ({ userId: 'user-1' }) };
    callbacks[0]({ metadata: { fromCache: true }, docs: [document], docChanges: () => [{ type: 'added', doc: document }] });
    await Promise.resolve();
    expect(mockChecklist).not.toHaveBeenCalled();

    const logDocument = { id: 'log-1', data: () => ({ userId: 'user-1' }) };
    // Server metadata can arrive after a cache snapshot with no docChanges;
    // the first authoritative snapshot must still materialize its full docs.
    callbacks[0]({ metadata: { fromCache: false }, docs: [document], docChanges: () => [] });
    callbacks[1]({ metadata: { fromCache: false }, docs: [logDocument], docChanges: () => [] });
    await vi.waitFor(() => {
      expect(mockChecklist).toHaveBeenCalledWith('user-1', { id: 'user-1_vehicle-1', data: { userId: 'user-1' } });
      expect(mockReconcileLogs).toHaveBeenCalledWith('user-1', [{ id: 'log-1', data: { userId: 'user-1' } }]);
    });
    callbacks[0]({ metadata: { fromCache: false }, docs: [document], docChanges: () => [] });
    callbacks[1]({ metadata: { fromCache: false }, docs: [], docChanges: () => [
      { type: 'removed', doc: logDocument },
    ] });
    await vi.waitFor(() => expect(mockReconcileLogs).toHaveBeenLastCalledWith('user-1', []));
    expect(mockChecklist).toHaveBeenCalledTimes(2);
    stop();
  });

  test('rejects an empty account ID', () => {
    expect(() => subscribeInspectionSnapshots('')).toThrow('Inspection snapshot subscription requires an account ID.');
  });
});
