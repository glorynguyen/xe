import { describe, expect, it } from 'vitest';
import type { SyncOutboxEntry } from './localDb';
import { evaluateOutboxEligibility } from './outboxEligibility';

const now = new Date('2026-12-26T12:00:00.000Z');

function operation(
  overrides: Partial<SyncOutboxEntry> = {},
): SyncOutboxEntry {
  return {
    sequence: 2,
    operationId: 'child-op',
    userId: 'account-a',
    entityType: 'maintenanceRecord',
    localId: 'record-1',
    remoteId: 'remote-record-1',
    operationType: 'create',
    payload: {},
    createdAt: new Date('2026-12-26T11:00:00.000Z'),
    status: 'pending',
    attemptCount: 0,
    ...overrides,
  };
}

describe('evaluateOutboxEligibility', () => {
  it('allows an operation only after every same-account dependency is acknowledged', () => {
    const child = operation({ dependsOnOperationIds: ['parent-op'] });
    const parent = operation({
      sequence: 1,
      operationId: 'parent-op',
      entityType: 'vehicle',
      localId: 'vehicle-1',
      status: 'acknowledged',
    });

    expect(evaluateOutboxEligibility(child, [child], [parent], now)).toEqual({
      status: 'eligible',
    });
  });

  it('waits for pending and inFlight dependencies', () => {
    for (const status of ['pending', 'inFlight'] as const) {
      const child = operation({ dependsOnOperationIds: ['parent-op'] });
      const parent = operation({ operationId: 'parent-op', status });
      expect(evaluateOutboxEligibility(child, [child], [parent], now).status).toBe('waiting');
    }
  });

  it('blocks missing, foreign-account, and blocked dependencies', () => {
    const child = operation({ dependsOnOperationIds: ['parent-op'] });
    expect(evaluateOutboxEligibility(child, [child], [undefined], now).status).toBe('blocked');

    const foreign = operation({ operationId: 'parent-op', userId: 'account-b', status: 'acknowledged' });
    expect(evaluateOutboxEligibility(child, [child], [foreign], now).status).toBe('blocked');

    const blocked = operation({ operationId: 'parent-op', status: 'blocked' });
    expect(evaluateOutboxEligibility(child, [child], [blocked], now).status).toBe('blocked');
  });

  it('preserves sequence ordering for the same entity and does not couple other accounts', () => {
    const child = operation();
    const earlier = operation({ sequence: 1, operationId: 'earlier-op' });
    expect(evaluateOutboxEligibility(child, [earlier, child], [], now).status).toBe('waiting');

    const otherAccount = operation({ sequence: 1, userId: 'account-b', operationId: 'other-account-op' });
    expect(evaluateOutboxEligibility(child, [otherAccount, child], [], now).status).toBe('eligible');
  });

  it('blocks behind a blocked earlier operation and respects retry time', () => {
    const child = operation();
    const earlier = operation({ sequence: 1, operationId: 'earlier-op', status: 'blocked' });
    expect(evaluateOutboxEligibility(child, [earlier, child], [], now).status).toBe('blocked');

    const notDue = operation({ nextAttemptAt: new Date(now.getTime() + 1000) });
    expect(evaluateOutboxEligibility(notDue, [notDue], [], now).status).toBe('not-due');
  });

  it('treats superseded earlier same-entity work as terminal for sequence ordering', () => {
    const child = operation({ sequence: 3 });
    const superseded = operation({ sequence: 1, operationId: 'old-conflict', status: 'superseded' });
    const acknowledged = operation({ sequence: 2, operationId: 'acknowledged-op', status: 'acknowledged' });
    expect(evaluateOutboxEligibility(child, [superseded, acknowledged, child], [], now)).toEqual({
      status: 'eligible',
    });
  });

  it('does not treat a superseded explicit dependency as successful delivery', () => {
    const child = operation({ dependsOnOperationIds: ['old-conflict'] });
    const superseded = operation({ sequence: 1, operationId: 'old-conflict', status: 'superseded' });
    expect(evaluateOutboxEligibility(child, [superseded, child], [superseded], now)).toEqual({
      status: 'waiting',
      reason: 'Dependency is not acknowledged: old-conflict',
    });
  });

});