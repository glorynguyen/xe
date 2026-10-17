import { renderHook, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const { mockTable, mockUnsubscribe, liveQueryMock } = vi.hoisted(() => {
  const mockUnsubscribe = vi.fn();
  return {
    mockUnsubscribe,
    mockTable: {
      toArray: vi.fn(),
      where: vi.fn(),
      equals: vi.fn(),
      add: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    liveQueryMock: vi.fn((fn: () => Promise<unknown>) => ({
      subscribe: (observer: { next: (v: unknown) => void; error: (e: unknown) => void }) => {
        fn()
          .then((r) => observer.next(r))
          .catch((e) => observer.error(e));
        return { unsubscribe: mockUnsubscribe };
      },
    })),
  };
});

vi.mock('dexie', () => ({ liveQuery: liveQueryMock }));

vi.mock('../services/localDb', () => ({
  fuelRecordsTable: mockTable,
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

import { useFuelRecords } from './useFuelRecords';
import { useAuth } from '../contexts/AuthContext';

const olderRecord = {
  id: 'f1',
  vehicleId: 'v1',
  date: new Date('2025-01-01'),
  odometer: 1000,
  liters: 40,
  fullTank: true,
  createdAt: new Date('2025-01-01'),
};

const newerRecord = {
  id: 'f2',
  vehicleId: 'v1',
  userId: 'user-1',
  date: new Date('2025-02-01'),
  odometer: 1500,
  liters: 35,
  fullTank: false,
  createdAt: new Date('2025-02-01'),
};

const mockAuthUser = (user: { uid: string } | null) =>
  vi.mocked(useAuth).mockReturnValue({ user } as unknown as ReturnType<typeof useAuth>);

describe('useFuelRecords', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthUser(null);
    mockTable.toArray.mockResolvedValue([olderRecord, newerRecord]);
    mockTable.where.mockReturnValue(mockTable);
    mockTable.equals.mockReturnValue(mockTable);
  });

  test('loads all records sorted newest first and defaults missing userId to local', async () => {
    const { result } = renderHook(() => useFuelRecords());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockTable.where).not.toHaveBeenCalled();
    expect(result.current.fuelRecords.map((r) => r.id)).toEqual(['f2', 'f1']);
    expect(result.current.fuelRecords[1].userId).toBe('local');
    expect(result.current.fuelRecords[0].userId).toBe('user-1');
  });

  test('filters by vehicleId when provided', async () => {
    const { result } = renderHook(() => useFuelRecords('v1'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockTable.where).toHaveBeenCalledWith('vehicleId');
    expect(mockTable.equals).toHaveBeenCalledWith('v1');
  });

  test('stops loading and logs when the query fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockTable.toArray.mockRejectedValueOnce(new Error('db failure'));

    const { result } = renderHook(() => useFuelRecords());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.fuelRecords).toEqual([]);
    expect(consoleSpy).toHaveBeenCalledWith('Error observing fuel records:', expect.any(Error));
    consoleSpy.mockRestore();
  });

  test('unsubscribes on unmount', async () => {
    const { result, unmount } = renderHook(() => useFuelRecords());
    await waitFor(() => expect(result.current.loading).toBe(false));
    unmount();
    expect(mockUnsubscribe).toHaveBeenCalled();
  });

  test('adds a record with generated id, signed-in userId and createdAt', async () => {
    mockAuthUser({ uid: 'user-9' });
    const { result } = renderHook(() => useFuelRecords());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const data = {
      vehicleId: 'v1',
      date: new Date('2025-03-01'),
      odometer: 2000,
      liters: 30,
      fullTank: true,
    };

    await result.current.addFuelRecord(data);

    expect(mockTable.add).toHaveBeenCalledWith(
      expect.objectContaining({
        ...data,
        id: expect.any(String),
        userId: 'user-9',
        createdAt: expect.any(Date),
      }),
    );
  });

  test('uses local userId when signed out', async () => {
    const { result } = renderHook(() => useFuelRecords());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await result.current.addFuelRecord({
      vehicleId: 'v1',
      date: new Date(),
      odometer: 1,
      liters: 1,
      fullTank: false,
    });

    expect(mockTable.add).toHaveBeenCalledWith(expect.objectContaining({ userId: 'local' }));
  });

  test('deletes a record by id', async () => {
    const { result } = renderHook(() => useFuelRecords());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await result.current.deleteFuelRecord('f1');
    expect(mockTable.delete).toHaveBeenCalledWith('f1');
  });
});
