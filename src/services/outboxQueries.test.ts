import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  where: vi.fn(),
  equals: vi.fn(),
  filter: vi.fn(),
  rows: [] as Array<Record<string, unknown>>,
}));

vi.mock('./localDb', () => ({
  syncOutboxTable: { where: mocks.where },
}));

import {
  getOutboxOperationsForEntity,
  getPendingOutboxOperationsForEntity,
} from './outboxQueries';

describe('outboxQueries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows = [];
    mocks.where.mockReturnValue({ equals: mocks.equals });
    mocks.equals.mockReturnValue({ filter: mocks.filter });
    mocks.filter.mockImplementation((predicate: (row: Record<string, unknown>) => boolean) => ({
      toArray: async () => mocks.rows.filter(predicate),
    }));
  });

  it('returns no rows without querying when the account or local identity is blank', async () => {
    await expect(getOutboxOperationsForEntity('  ', 'fuelRecord', 'fuel-1')).resolves.toEqual([]);
    await expect(getOutboxOperationsForEntity('account-a', 'fuelRecord', '  ')).resolves.toEqual([]);
    expect(mocks.where).not.toHaveBeenCalled();
  });

  it('scopes entity queries by account and local identity after the indexed entity-type query', async () => {
    const expected = {
      sequence: 1,
      operationId: 'fuel-op-1',
      userId: 'account-a',
      entityType: 'fuelRecord',
      localId: 'fuel-1',
      status: 'pending',
    };
    mocks.rows = [
      expected,
      { ...expected, sequence: 2, operationId: 'other-user', userId: 'account-b' },
      { ...expected, sequence: 3, operationId: 'other-entity', localId: 'fuel-2' },
    ];

    await expect(getOutboxOperationsForEntity('account-a', 'fuelRecord', 'fuel-1'))
      .resolves.toEqual([expected]);

    expect(mocks.where).toHaveBeenCalledWith('entityType');
    expect(mocks.equals).toHaveBeenCalledWith('fuelRecord');
    expect(mocks.filter).toHaveBeenCalledTimes(1);
  });

  it('excludes acknowledged and superseded operations but retains unresolved work', async () => {
    mocks.rows = [
      { sequence: 1, operationId: 'pending', userId: 'account-a', entityType: 'fuelRecord', localId: 'fuel-1', status: 'pending' },
      { sequence: 2, operationId: 'in-flight', userId: 'account-a', entityType: 'fuelRecord', localId: 'fuel-1', status: 'inFlight' },
      { sequence: 3, operationId: 'blocked', userId: 'account-a', entityType: 'fuelRecord', localId: 'fuel-1', status: 'blocked' },
      { sequence: 4, operationId: 'acknowledged', userId: 'account-a', entityType: 'fuelRecord', localId: 'fuel-1', status: 'acknowledged' },
      { sequence: 5, operationId: 'superseded', userId: 'account-a', entityType: 'fuelRecord', localId: 'fuel-1', status: 'superseded' },
    ];

    const result = await getPendingOutboxOperationsForEntity('account-a', 'fuelRecord', 'fuel-1');

    expect(result.map((operation) => operation.operationId)).toEqual(['pending', 'in-flight', 'blocked']);
  });
});
