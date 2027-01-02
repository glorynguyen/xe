import { renderHook, waitFor } from '@testing-library/react';
import { useReminderTypes } from './useReminderTypes';
import { useAuth } from '../contexts/AuthContext';
import {
  getReminderTypeProvider,
  getReminderTypeSnapshotProvider,
  ReminderTypeRepository,
} from '../services/providers/ReminderTypeRepository';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({ useAuth: vi.fn() }));

vi.mock('../services/providers/ReminderTypeRepository', () => ({
  getReminderTypeProvider: vi.fn(),
  getReminderTypeSnapshotProvider: vi.fn(),
  ReminderTypeRepository: vi.fn().mockImplementation(function () {
    return {
      subscribe: vi.fn((callback) => {
        callback([{ id: 'oil-change', name: 'Oil Change' }]);
        return vi.fn();
      }),
      createCustomType: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
  }),
}));

describe('useReminderTypes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: null } as unknown as ReturnType<typeof useAuth>);
    vi.mocked(getReminderTypeProvider).mockReturnValue(
      {} as unknown as ReturnType<typeof getReminderTypeProvider>,
    );
    vi.mocked(getReminderTypeSnapshotProvider).mockReturnValue(null);
  });

  test('loads reminder types from the repository', async () => {
    const { result } = renderHook(() => useReminderTypes());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.reminderTypes).toEqual([{ id: 'oil-change', name: 'Oil Change' }]);
  });

  test('passes the selected Vehicle filter to the repository', () => {
    renderHook(() => useReminderTypes('v1'));
    const repository = vi.mocked(ReminderTypeRepository).mock.results[0].value as unknown as {
      subscribe: ReturnType<typeof vi.fn>;
    };
    expect(repository.subscribe).toHaveBeenCalledWith(expect.any(Function), 'v1');
  });

  test('creates the authenticated local provider and cloud snapshot source separately', () => {
    const user = { uid: 'account-1' };
    vi.mocked(useAuth).mockReturnValue({ user } as unknown as ReturnType<typeof useAuth>);
    const localProvider = {} as ReturnType<typeof getReminderTypeProvider>;
    const snapshotProvider = {} as NonNullable<ReturnType<typeof getReminderTypeSnapshotProvider>>;
    vi.mocked(getReminderTypeProvider).mockReturnValue(localProvider);
    vi.mocked(getReminderTypeSnapshotProvider).mockReturnValue(snapshotProvider);

    renderHook(() => useReminderTypes());

    expect(getReminderTypeProvider).toHaveBeenCalledWith(user);
    expect(getReminderTypeSnapshotProvider).toHaveBeenCalledWith(user);
    expect(ReminderTypeRepository).toHaveBeenCalledWith(localProvider, snapshotProvider);
  });

  test('forwards custom type creation options', async () => {
    const { result } = renderHook(() => useReminderTypes());
    const repository = vi.mocked(ReminderTypeRepository).mock.results[0].value as unknown as {
      createCustomType: ReturnType<typeof vi.fn>;
    };
    const options = { km: 10000, days: 365, vehicleId: 'v1' };
    await result.current.createCustomType('Spark Plugs', '🔌', options);
    expect(repository.createCustomType).toHaveBeenCalledWith('Spark Plugs', '🔌', options);
  });
});
