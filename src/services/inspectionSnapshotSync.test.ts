import { beforeEach, describe, expect, test, vi } from 'vitest';

const mockOnSnapshot = vi.hoisted(() => vi.fn());
const mockCollection = vi.hoisted(() => vi.fn((...args: unknown[]) => ({ collection: args })));
const mockQuery = vi.hoisted(() => vi.fn((...args: unknown[]) => ({ query: args })));
const mockWhere = vi.hoisted(() => vi.fn((...args: unknown[]) => ({ where: args })));
const mockChecklistReconcile = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const mockReconcileLogs = vi.hoisted(() => vi.fn().mockResolvedValue({}));

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  where: (...args: unknown[]) => mockWhere(...args),
}));
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('./inspectionSnapshotReconciliation', () => ({
  reconcileInspectionChecklistSnapshots: (...args: unknown[]) => mockChecklistReconcile(...args),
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
    expect(mockChecklistReconcile).not.toHaveBeenCalled();

    const logDocument = { id: 'log-1', data: () => ({ userId: 'user-1' }) };
    // Server metadata can arrive after a cache snapshot with no docChanges;
    // the first authoritative snapshot must still materialize its full docs.
    callbacks[0]({ metadata: { fromCache: false }, docs: [document], docChanges: () => [] });
    callbacks[1]({ metadata: { fromCache: false }, docs: [logDocument], docChanges: () => [] });
    await vi.waitFor(() => {
      expect(mockChecklistReconcile).toHaveBeenCalledWith('user-1', [{ id: 'user-1_vehicle-1', data: { userId: 'user-1' } }]);
      expect(mockReconcileLogs).toHaveBeenCalledWith('user-1', [{ id: 'log-1', data: { userId: 'user-1' } }]);
    });
    callbacks[0]({ metadata: { fromCache: false }, docs: [document], docChanges: () => [] });
    callbacks[1]({ metadata: { fromCache: false }, docs: [], docChanges: () => [
      { type: 'removed', doc: logDocument },
    ] });
    await vi.waitFor(() => expect(mockReconcileLogs).toHaveBeenLastCalledWith('user-1', []));
    expect(mockChecklistReconcile).toHaveBeenCalledTimes(2);
    stop();
  });

  test('logs listener errors and recovers from queued reconciliation failures', async () => {
    type MockSnapshot = {
      metadata: { fromCache: boolean };
      docs: Array<{ id: string; data: () => Record<string, unknown> }>;
      docChanges: () => Array<{ type: string; doc: { id: string; data: () => Record<string, unknown> } }>;
    };
    const callbacks: Array<(snapshot: MockSnapshot) => void> = [];
    const errors: Array<(error: Error) => void> = [];
    mockOnSnapshot.mockImplementation((
      _query: unknown,
      _options: unknown,
      next: (snapshot: MockSnapshot) => void,
      error: (failure: Error) => void,
    ) => {
      callbacks.push(next);
      errors.push(error);
      return vi.fn();
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const listenerError = new Error('listener denied');
    const reconcileError = new Error('materializer failed');
    mockChecklistReconcile.mockRejectedValueOnce(reconcileError);
    const stop = subscribeInspectionSnapshots('user-1');

    errors[0](listenerError);
    errors[1](listenerError);
    expect(consoleError).toHaveBeenCalledWith('Inspection checklist snapshot listener failed:', listenerError);
    expect(consoleError).toHaveBeenCalledWith('Inspection log snapshot listener failed:', listenerError);

    callbacks[0]({
      metadata: { fromCache: false },
      docs: [{ id: 'user-1_vehicle-1', data: () => ({ userId: 'user-1' }) }],
      docChanges: () => [],
    });
    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith('Inspection snapshot reconciliation failed:', reconcileError);
    });
    stop();
    consoleError.mockRestore();
  });

  test('does not reconcile queued snapshots after the account listener is stopped', async () => {
    type MockSnapshot = {
      metadata: { fromCache: boolean };
      docs: Array<{ id: string; data: () => Record<string, unknown> }>;
      docChanges: () => Array<{ type: string; doc: { id: string; data: () => Record<string, unknown> } }>;
    };
    let checklistNext: ((snapshot: MockSnapshot) => void) | undefined;
    mockOnSnapshot.mockImplementation((_query: unknown, _options: unknown, next: (snapshot: MockSnapshot) => void) => {
      if (!checklistNext) checklistNext = next;
      return vi.fn();
    });
    const stop = subscribeInspectionSnapshots('user-1');
    checklistNext?.({
      metadata: { fromCache: false },
      docs: [{ id: 'user-1_vehicle-1', data: () => ({ userId: 'user-1' }) }],
      docChanges: () => [],
    });
    stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(mockChecklistReconcile).not.toHaveBeenCalled();
  });

  test('rejects an empty account ID', () => {
    expect(() => subscribeInspectionSnapshots('')).toThrow('Inspection snapshot subscription requires an account ID.');
  });
});
