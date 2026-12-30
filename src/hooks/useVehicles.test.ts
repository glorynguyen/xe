import { act, renderHook, waitFor } from '@testing-library/react';
import { useVehicles, clearVehicleSyncReady, markVehicleSyncReady } from './useVehicles';
import { useAuth } from '../contexts/AuthContext';
import { getVehicleProvider } from '../services/providers/VehicleRepository';
import { processAccountSyncOutbox } from '../services/syncOutboxWorker';
import { processReceiptPhotoJobs } from '../services/receiptPhotoWorker';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { advanceAuthSessionGeneration, getAuthSessionGeneration } from '../services/authSession';

vi.mock('dexie', () => ({
  liveQuery: (query: () => Promise<Array<{ operationId: string; nextAttemptAt?: Date }>>) => ({
    subscribe: (observer: { next: (value: Array<{ operationId: string; nextAttemptAt?: Date }>) => void; error?: (error: unknown) => void }) => {
      void query().then(observer.next).catch((error) => observer.error?.(error));
      return { unsubscribe: vi.fn() };
    },
  }),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../services/providers/FirestoreVehicleProvider', () => ({ FirestoreVehicleProvider: class { getVehicles = vi.fn(() => vi.fn()); } }));
const cloudIntentMocks = vi.hoisted(() => ({ onChange: undefined as (() => void) | undefined, unsubscribe: vi.fn() }));
vi.mock('../services/receiptPhotoIntentReconciliation', () => ({
  subscribeToReceiptPhotoIntentChanges: vi.fn((_uid: string, onChange: () => void) => {
    cloudIntentMocks.onChange = onChange;
    return cloudIntentMocks.unsubscribe;
  }),
}));
vi.mock('../services/receiptPhotoWorker', () => ({
  processReceiptPhotoJobs: vi.fn().mockResolvedValue({ claimed: 0, cloudClaimed: 0, completed: 0, failed: 0, skipped: 0, stale: 0, hasMoreReconciliation: false }),
}));
vi.mock('../services/syncOutboxWorker', () => ({
  processAccountSyncOutbox: vi.fn().mockResolvedValue({
    considered: 0, claimed: 0, completed: 0, retried: 0, blocked: 0, skipped: 0, stale: 0, ambiguous: 0,
  }),
}));
const localDbMocks = vi.hoisted(() => ({
  entries: [] as Array<Record<string, unknown>>,
  photoJobs: [] as Array<Record<string, unknown>>,
}));
vi.mock('../services/localDb', () => ({
  receiptPhotoJobsTable: {
    where: () => ({ equals: () => ({ toArray: vi.fn().mockImplementation(async () => localDbMocks.photoJobs) }) }),
  },
  syncOutboxTable: {
    where: () => ({
      equals: () => ({
        toArray: vi.fn().mockImplementation(async () => localDbMocks.entries),
        filter: (predicate: (entry: Record<string, unknown>) => boolean) => ({
          toArray: vi.fn().mockImplementation(async () => localDbMocks.entries.filter(predicate)),
        }),
      }),
    }),
  },
}));

vi.mock('../services/providers/VehicleRepository', () => ({
  getVehicleProvider: vi.fn(),
}));

describe('useVehicles', () => {
  const mockUnsubscribe = vi.fn();
  const mockProvider = {
    getVehicles: vi.fn((cb) => {
      cb([{ id: 'v1', nickname: 'Civic' }]);
      return mockUnsubscribe;
    }),
    addVehicle: vi.fn(),
    updateVehicle: vi.fn(),
    deleteVehicle: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    clearVehicleSyncReady();
    localDbMocks.entries = [];
    localDbMocks.photoJobs = [];
    cloudIntentMocks.onChange = undefined;
    cloudIntentMocks.unsubscribe.mockClear();
    (useAuth as any).mockReturnValue({ user: null });
    (getVehicleProvider as any).mockReturnValue(mockProvider);
  });

  test('clears readiness when the same UID starts a new AuthContext session', async () => {
    const firstSession = { uid: 'same-user' };
    localDbMocks.entries = [{ operationId: 'same-user-pending', entityType: 'maintenanceRecord', status: 'pending' }];
    (useAuth as any).mockReturnValue({ user: firstSession });
    const { rerender } = renderHook(() => useVehicles({ syncRuntime: true }));

    window.dispatchEvent(new CustomEvent('vehicle-sync-ready', {
      detail: { userId: 'same-user' },
    }));
    await waitFor(() => expect(processAccountSyncOutbox).toHaveBeenCalledTimes(1));

    vi.mocked(processAccountSyncOutbox).mockClear();
    (useAuth as any).mockReturnValue({ user: null });
    rerender();
    (useAuth as any).mockReturnValue({ user: { uid: 'same-user' } });
    rerender();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(processAccountSyncOutbox).not.toHaveBeenCalled();
  });

  test('restores readiness when a page hook mounts after the App readiness event', async () => {
    const user = { uid: 'late-mounted-page', email: null, displayName: null, photoURL: null };
    localDbMocks.entries = [{ operationId: 'late-page-pending', entityType: 'maintenanceRecord', status: 'pending' }];
    (useAuth as any).mockReturnValue({ user });
    markVehicleSyncReady(user);

    renderHook(() => useVehicles({ syncRuntime: true }));
    const page = renderHook(() => useVehicles());

    await waitFor(() => expect(processAccountSyncOutbox).toHaveBeenCalledWith(user.uid, 10, expect.any(Date), expect.any(Number)));
    vi.mocked(processAccountSyncOutbox).mockClear();

    await act(async () => {
      await page.result.current.addVehicle({ nickname: 'Page-created vehicle' } as any);
    });
    await waitFor(() => expect(processAccountSyncOutbox).toHaveBeenCalledWith(user.uid, 10, expect.any(Date), expect.any(Number)));
  });

  test('keeps every bounded replay batch tied to the session that started it', async () => {
    const user = { uid: 'same-session-batch-user' };
    (useAuth as any).mockReturnValue({ user });
    markVehicleSyncReady(user as any);

    vi.mocked(processAccountSyncOutbox)
      .mockImplementationOnce(async () => {
        advanceAuthSessionGeneration();
        return {
          considered: 10, claimed: 10, completed: 10, retried: 0,
          blocked: 0, skipped: 0, stale: 0, ambiguous: 0,
        };
      })
      .mockResolvedValueOnce({
        considered: 0, claimed: 0, completed: 0, retried: 0,
        blocked: 0, skipped: 0, stale: 0, ambiguous: 0,
      });

    renderHook(() => useVehicles({ syncRuntime: true }));
    await waitFor(() => expect(processAccountSyncOutbox).toHaveBeenCalledTimes(2));

    const firstGeneration = vi.mocked(processAccountSyncOutbox).mock.calls[0][3];
    const secondGeneration = vi.mocked(processAccountSyncOutbox).mock.calls[1][3];
    expect(firstGeneration).toBe(secondGeneration);
    expect(firstGeneration).not.toBe(getAuthSessionGeneration());
  });

  test('does not start receipt photo replay after the same UID session is replaced during outbox replay', async () => {
    const user = { uid: 'same-uid-replaced-before-photo-replay' };
    (useAuth as any).mockReturnValue({ user });
    markVehicleSyncReady(user as any);
    vi.mocked(processAccountSyncOutbox).mockImplementationOnce(async () => {
      advanceAuthSessionGeneration();
      return {
        considered: 0, claimed: 0, completed: 0, retried: 0,
        blocked: 0, skipped: 0, stale: 0, ambiguous: 0,
      };
    });

    renderHook(() => useVehicles({ syncRuntime: true }));
    await waitFor(() => expect(processAccountSyncOutbox).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });

    expect(processReceiptPhotoJobs).not.toHaveBeenCalled();
  });

  test('runs startup reconciliation for a ready account even with no local pending rows', async () => {
    const user = { uid: 'startup-reconcile-user' };
    (useAuth as any).mockReturnValue({ user });
    markVehicleSyncReady(user as any);
    renderHook(() => useVehicles({ syncRuntime: true }));
    await waitFor(() => expect(processReceiptPhotoJobs).toHaveBeenCalledWith(user.uid, 5, expect.any(Date), expect.any(Number)));
  });

  test('wakes the App-owned runtime for pending receipt photo jobs after readiness', async () => {
    (useAuth as any).mockReturnValue({ user: { uid: 'photo-user' } });
    localDbMocks.photoJobs = [{ jobId: 'photo-op_photo-1_upload', status: 'pending' }];
    renderHook(() => useVehicles({ syncRuntime: true }));
    window.dispatchEvent(new CustomEvent('vehicle-sync-ready', { detail: { userId: 'photo-user' } }));
    await waitFor(() => expect(processReceiptPhotoJobs).toHaveBeenCalledWith('photo-user', 5, expect.any(Date), expect.any(Number)));
  });


  test('wakes receipt photo replay when another device changes a cloud intent', async () => {
    const user = { uid: 'cross-device-photo-user' };
    (useAuth as any).mockReturnValue({ user });
    markVehicleSyncReady(user as any);
    renderHook(() => useVehicles({ syncRuntime: true }));
    await waitFor(() => expect(processReceiptPhotoJobs).toHaveBeenCalledWith(user.uid, 5, expect.any(Date), expect.any(Number)));
    vi.mocked(processReceiptPhotoJobs).mockClear();
    act(() => cloudIntentMocks.onChange?.());
    await waitFor(() => expect(processReceiptPhotoJobs).toHaveBeenCalledWith(user.uid, 5, expect.any(Date), expect.any(Number)));
  });

  test('retries the account runtime after a transient receipt photo worker failure', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    (useAuth as any).mockReturnValue({ user: { uid: 'photo-worker-retry-user' } });
    vi.mocked(processReceiptPhotoJobs).mockRejectedValueOnce(new Error('temporary Storage outage'));

    try {
      renderHook(() => useVehicles({ syncRuntime: true }));
      await act(async () => {
        window.dispatchEvent(new CustomEvent('vehicle-sync-ready', {
          detail: { userId: 'photo-worker-retry-user' },
        }));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(processReceiptPhotoJobs).toHaveBeenCalledTimes(1);
      expect(consoleError).toHaveBeenCalledWith(
        'Account sync replay failed:', expect.any(Error),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_100);
      });
      expect(processReceiptPhotoJobs).toHaveBeenCalledTimes(2);
    } finally {
      consoleError.mockRestore();
      vi.useRealTimers();
    }
  });

  test('drains a queue beyond one ten-operation batch in bounded slices', async () => {
    (useAuth as any).mockReturnValue({ user: { uid: 'queue-user' } });
    localDbMocks.entries = Array.from({ length: 11 }, (_, index) => ({
      operationId: `queue-op-${index}`, entityType: 'vehicle', status: 'pending',
    }));
    vi.mocked(processAccountSyncOutbox)
      .mockResolvedValueOnce({
        considered: 10, claimed: 10, completed: 10, retried: 0, blocked: 0, skipped: 0, stale: 0, ambiguous: 0,
      })
      .mockResolvedValueOnce({
        considered: 1, claimed: 1, completed: 1, retried: 0, blocked: 0, skipped: 0, stale: 0, ambiguous: 0,
      });

    renderHook(() => useVehicles({ syncRuntime: true }));
    window.dispatchEvent(new CustomEvent('vehicle-sync-ready', {
      detail: { userId: 'queue-user' },
    }));

    await waitFor(() => expect(processAccountSyncOutbox).toHaveBeenCalledTimes(2));
  });

  test('schedules a retry at the persisted nextAttemptAt without another user event', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    localDbMocks.entries = [{
      userId: 'retry-user',
      entityType: 'maintenanceRecord',
      status: 'pending',
      operationId: 'retry-op',
      nextAttemptAt: new Date('2026-12-27T10:00:01.000Z'),
    }];
    vi.mocked(processAccountSyncOutbox)
      .mockResolvedValueOnce({
        considered: 1, claimed: 1, completed: 0, retried: 1, blocked: 0, skipped: 0, stale: 0, ambiguous: 0,
      })
      .mockResolvedValueOnce({
        considered: 1, claimed: 1, completed: 1, retried: 0, blocked: 0, skipped: 0, stale: 0, ambiguous: 0,
      });
    (useAuth as any).mockReturnValue({ user: { uid: 'retry-user' } });

    try {
      renderHook(() => useVehicles({ syncRuntime: true }));
      await act(async () => {
        window.dispatchEvent(new CustomEvent('vehicle-sync-ready', {
          detail: { userId: 'retry-user' },
        }));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(processAccountSyncOutbox).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100);
      });
      expect(processAccountSyncOutbox).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      localDbMocks.entries = [];
    }
  });

  test('schedules receipt photo retries at their persisted nextAttemptAt', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
    localDbMocks.photoJobs = [{
      userId: 'photo-retry-user', jobId: 'photo-retry-job', status: 'pending',
      nextAttemptAt: new Date('2026-12-27T10:00:01.000Z'),
    }];
    (useAuth as any).mockReturnValue({ user: { uid: 'photo-retry-user' } });

    try {
      renderHook(() => useVehicles({ syncRuntime: true }));
      await act(async () => {
        window.dispatchEvent(new CustomEvent('vehicle-sync-ready', {
          detail: { userId: 'photo-retry-user' },
        }));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(processReceiptPhotoJobs).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100);
      });
      expect(processReceiptPhotoJobs).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      localDbMocks.photoJobs = [];
    }
  });

  test('should fetch vehicles on mount', async () => {
    const { result } = renderHook(() => useVehicles());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.vehicles).toEqual([{ id: 'v1', nickname: 'Civic' }]);
    expect(mockProvider.getVehicles).toHaveBeenCalled();
  });

  test('should unsubscribe on unmount', () => {
    const { unmount } = renderHook(() => useVehicles());
    unmount();
    expect(mockUnsubscribe).toHaveBeenCalled();
  });

  test('should call provider for addVehicle', async () => {
    const { result } = renderHook(() => useVehicles());
    const vehicleData = { nickname: 'Accord' };
    await result.current.addVehicle(vehicleData as any);
    expect(mockProvider.addVehicle).toHaveBeenCalledWith(vehicleData);
  });

  test('should call provider for updateVehicle', async () => {
    const { result } = renderHook(() => useVehicles());
    const updates = { nickname: 'Accord Updated' };
    await result.current.updateVehicle('v1', updates);
    expect(mockProvider.updateVehicle).toHaveBeenCalledWith('v1', updates);
  });

  test('should call provider for deleteVehicle', async () => {
    const { result } = renderHook(() => useVehicles());
    await result.current.deleteVehicle('v1');
    expect(mockProvider.deleteVehicle).toHaveBeenCalledWith('v1');
  });
});
