import { describe, test, expect, vi, beforeEach } from 'vitest';

const { mockLocalProvider, mockSnapshotProvider } = vi.hoisted(() => ({
  mockLocalProvider: {
    getReminderTypes: vi.fn(),
    getAll: vi.fn(() => Promise.resolve([])),
    getById: vi.fn(() => Promise.resolve(null)),
    create: vi.fn(() => Promise.resolve('new-id')),
    update: vi.fn(() => Promise.resolve()),
    delete: vi.fn(() => Promise.resolve()),
  },
  mockSnapshotProvider: {
    subscribeRemoteSnapshots: vi.fn(() => vi.fn()),
  },
}));

vi.mock('./IndexedDBReminderTypeProvider', () => ({
  IndexedDBReminderTypeProvider: class {
    constructor() { return mockLocalProvider; }
  },
}));

vi.mock('./FirestoreReminderTypeProvider', () => ({
  FirestoreReminderTypeSnapshotProvider: class {
    constructor() { return mockSnapshotProvider; }
  },
}));

import {
  getReminderTypeProvider,
  getReminderTypeSnapshotProvider,
  ReminderTypeRepository,
} from './ReminderTypeRepository';
import { IReminderTypeProvider } from './types';
import { ReminderType, User } from '../../types';
import { DEFAULT_REMINDER_TYPES } from '../defaults';

describe('ReminderType provider routing', () => {
  const user = { uid: 'user123', email: 'test@test.com', displayName: 'Test' } as User;

  test('always uses IndexedDB for CRUD regardless of connectivity', () => {
    expect(getReminderTypeProvider(user)).toBe(mockLocalProvider);
    expect(getReminderTypeProvider(null)).toBe(mockLocalProvider);
  });

  test('uses Firestore only as an authenticated snapshot source', () => {
    expect(getReminderTypeSnapshotProvider(user)).toBe(mockSnapshotProvider);
    expect(getReminderTypeSnapshotProvider(null)).toBeNull();
  });
});

describe('ReminderTypeRepository', () => {
  let localProvider: IReminderTypeProvider;
  let repository: ReminderTypeRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    localProvider = {
      getReminderTypes: vi.fn((onUpdate) => {
        onUpdate([]);
        return vi.fn();
      }),
      getAll: vi.fn(() => Promise.resolve([])),
      getById: vi.fn(() => Promise.resolve(null)),
      create: vi.fn(() => Promise.resolve('custom-type-id')),
      update: vi.fn(() => Promise.resolve()),
      delete: vi.fn(() => Promise.resolve()),
    };
    repository = new ReminderTypeRepository(localProvider, mockSnapshotProvider);
  });

  test('subscribes to cloud snapshots and renders the Dexie live query', () => {
    const onUpdate = vi.fn();
    const stopLocal = vi.fn();
    const stopSnapshots = vi.fn();
    vi.mocked(localProvider.getReminderTypes).mockImplementation((callback) => {
      callback([...DEFAULT_REMINDER_TYPES]);
      return stopLocal;
    });
    vi.mocked(mockSnapshotProvider.subscribeRemoteSnapshots).mockReturnValue(stopSnapshots);

    const unsubscribe = repository.subscribe(onUpdate, 'vehicle-local-id');

    expect(mockSnapshotProvider.subscribeRemoteSnapshots).toHaveBeenCalledOnce();
    expect(localProvider.getReminderTypes).toHaveBeenCalledWith(expect.any(Function), 'vehicle-local-id');
    expect(onUpdate).toHaveBeenCalledWith(DEFAULT_REMINDER_TYPES);
    unsubscribe();
    expect(stopSnapshots).toHaveBeenCalledOnce();
    expect(stopLocal).toHaveBeenCalledOnce();
  });

  test('merges default types into the local result without duplicating them', () => {
    const onUpdate = vi.fn();
    vi.mocked(localProvider.getReminderTypes).mockImplementation((callback) => {
      callback([{ id: 'custom-1', name: 'Custom', icon: '⚙️', isCustom: true }]);
      return vi.fn();
    });
    repository.subscribe(onUpdate);
    expect(onUpdate).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: 'oil-change' }),
      expect.objectContaining({ id: 'custom-1' }),
    ]));
  });

  test('reads and mutates only through the local provider', async () => {
    await repository.createCustomType('Air Filter', '🌬️', { km: 10000, days: 365, vehicleId: 'v1' });
    await repository.update('custom-1', { name: 'Updated' });
    await repository.delete('custom-1');
    await repository.getAll('v1');
    await repository.getById('custom-1');

    expect(localProvider.create).toHaveBeenCalledWith({
      name: 'Air Filter',
      icon: '🌬️',
      isCustom: true,
      vehicleId: 'v1',
      defaultIntervalKm: 10000,
      defaultIntervalDays: 365,
    });
    expect(localProvider.update).toHaveBeenCalledWith('custom-1', { name: 'Updated' });
    expect(localProvider.delete).toHaveBeenCalledWith('custom-1');
    expect(localProvider.getAll).toHaveBeenCalledWith('v1');
    expect(localProvider.getById).toHaveBeenCalledWith('custom-1');
    expect(mockSnapshotProvider.subscribeRemoteSnapshots).not.toHaveBeenCalled();
  });

  test('does not allow default reminder types to be mutated', async () => {
    await expect(repository.update('oil-change', { name: 'Modified' })).rejects.toThrow(
      'Cannot update default reminder types.',
    );
    await expect(repository.delete('oil-change')).rejects.toThrow(
      'Cannot delete default reminder types.',
    );
  });

  test('returns default type without querying local provider', async () => {
    await expect(repository.getById('oil-change')).resolves.toEqual(
      expect.objectContaining({ id: 'oil-change', name: 'Oil Change' }),
    );
    expect(localProvider.getById).not.toHaveBeenCalled();
  });
});
