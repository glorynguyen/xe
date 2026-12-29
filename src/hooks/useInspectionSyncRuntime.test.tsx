import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const mockLiveQuery = vi.hoisted(() => vi.fn());
const mockSubscribeInspectionSnapshots = vi.hoisted(() => vi.fn(() => vi.fn()));
const mockSubscribeVehicleDocumentSnapshots = vi.hoisted(() => vi.fn(() => vi.fn()));
const mockSubscribeFuelRecordSnapshots = vi.hoisted(() => vi.fn(() => vi.fn()));
const mockSubscribePartSnapshots = vi.hoisted(() => vi.fn(() => vi.fn()));
const mockSubscribeOilChangeSnapshots = vi.hoisted(() => vi.fn(() => vi.fn()));
const mockIsVehicleSyncReady = vi.hoisted(() => vi.fn(() => false));
const mockIdentityTable = vi.hoisted(() => ({
  where: vi.fn(() => ({ equals: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })) })),
}));

vi.mock('dexie', () => ({ liveQuery: mockLiveQuery }));
vi.mock('../services/localDb', () => ({ syncIdentityMapTable: mockIdentityTable }));
vi.mock('../services/inspectionSnapshotSync', () => ({
  subscribeInspectionSnapshots: mockSubscribeInspectionSnapshots,
}));
vi.mock('../services/vehicleDocumentSnapshotSync', () => ({
  subscribeVehicleDocumentSnapshots: mockSubscribeVehicleDocumentSnapshots,
}));
vi.mock('../services/fuelRecordSnapshotSync', () => ({
  subscribeFuelRecordSnapshots: mockSubscribeFuelRecordSnapshots,
}));
vi.mock('../services/partSnapshotSync', () => ({
  subscribePartSnapshots: mockSubscribePartSnapshots,
}));
vi.mock('../services/oilChangeSnapshotSync', () => ({
  subscribeOilChangeSnapshots: mockSubscribeOilChangeSnapshots,
}));
vi.mock('./useVehicles', () => ({ isVehicleSyncReady: mockIsVehicleSyncReady }));

import { useInspectionSyncRuntime } from './useInspectionSyncRuntime';

describe('useInspectionSyncRuntime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    mockIsVehicleSyncReady.mockReturnValue(false);
    mockLiveQuery.mockImplementation(() => ({
      subscribe: vi.fn(() => ({ unsubscribe: vi.fn() })),
    }));
    mockSubscribeInspectionSnapshots.mockImplementation(() => vi.fn());
    mockSubscribeVehicleDocumentSnapshots.mockImplementation(() => vi.fn());
    mockSubscribeFuelRecordSnapshots.mockImplementation(() => vi.fn());
    mockSubscribePartSnapshots.mockImplementation(() => vi.fn());
    mockSubscribeOilChangeSnapshots.mockImplementation(() => vi.fn());
  });

  test('executes the account-scoped Vehicle identity query before starting the mirror', async () => {
    const user = { uid: 'user-1', email: null, displayName: null, photoURL: null };
    mockIsVehicleSyncReady.mockReturnValue(true);
    const identityUnsubscribe = vi.fn();
    let runIdentityQuery: (() => Promise<string>) | undefined;
    let identityObserver: { next: (key: string) => void; error: (error: Error) => void } | undefined;
    mockLiveQuery.mockImplementation((query: () => Promise<string>) => ({
      subscribe: (observer: { next: (key: string) => void; error: (error: Error) => void }) => {
        runIdentityQuery = query;
        identityObserver = observer;
        return { unsubscribe: identityUnsubscribe };
      },
    }));
    const { unmount } = renderHook(() => useInspectionSyncRuntime(user));
    await act(async () => {
      const key = await runIdentityQuery!();
      identityObserver!.next(key);
    });
    await vi.waitFor(() => expect(mockSubscribeInspectionSnapshots).toHaveBeenCalledWith('user-1'));
    expect(mockSubscribeVehicleDocumentSnapshots).toHaveBeenCalledWith('user-1');
    expect(mockSubscribeFuelRecordSnapshots).toHaveBeenCalledWith('user-1');
    expect(mockSubscribePartSnapshots).toHaveBeenCalledWith('user-1');
    expect(mockSubscribeOilChangeSnapshots).toHaveBeenCalledWith('user-1');
    expect(mockIdentityTable.where).toHaveBeenCalledWith('userId');
    unmount();
    expect(identityUnsubscribe).toHaveBeenCalledOnce();
  });

  test('logs failures from the Vehicle identity observer', () => {
    const user = { uid: 'user-1', email: null, displayName: null, photoURL: null };
    const observerError = new Error('identity query failed');
    const identityUnsubscribe = vi.fn();
    mockIsVehicleSyncReady.mockReturnValue(true);
    mockLiveQuery.mockImplementation(() => ({
      subscribe: (observer: { next: (key: string) => void; error: (error: Error) => void }) => {
        observer.error(observerError);
        return { unsubscribe: identityUnsubscribe };
      },
    }));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = renderHook(() => useInspectionSyncRuntime(user));
    expect(consoleError).toHaveBeenCalledWith(
      'Unable to observe Vehicle identities for Inspection sync:',
      observerError,
    );
    unmount();
    expect(identityUnsubscribe).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });

  test('starts after session readiness and restarts when Vehicle identity mappings change', () => {
    const user = { uid: 'user-1', email: null, displayName: null, photoURL: null };
    let identityObserver: { next: (key: string) => void } | undefined;
    const identityUnsubscribe = vi.fn();
    mockLiveQuery.mockImplementation(() => ({
      subscribe: (observer: { next: (key: string) => void }) => {
        identityObserver = observer;
        return { unsubscribe: identityUnsubscribe };
      },
    }));

    const stopFirstMirror = vi.fn();
    const stopSecondMirror = vi.fn();
    const stopThirdMirror = vi.fn();
    const stopVehicleDocuments = [vi.fn(), vi.fn(), vi.fn()];
    const stopFuelRecords = [vi.fn(), vi.fn(), vi.fn()];
    const stopParts = [vi.fn(), vi.fn(), vi.fn()];
    const stopOilChanges = [vi.fn(), vi.fn(), vi.fn()];
    mockSubscribeInspectionSnapshots.mockReturnValueOnce(stopFirstMirror)
      .mockReturnValueOnce(stopSecondMirror).mockReturnValueOnce(stopThirdMirror);
    mockSubscribeVehicleDocumentSnapshots.mockReturnValueOnce(stopVehicleDocuments[0])
      .mockReturnValueOnce(stopVehicleDocuments[1]).mockReturnValueOnce(stopVehicleDocuments[2]);
    mockSubscribeFuelRecordSnapshots.mockReturnValueOnce(stopFuelRecords[0])
      .mockReturnValueOnce(stopFuelRecords[1]).mockReturnValueOnce(stopFuelRecords[2]);
    mockSubscribePartSnapshots.mockReturnValueOnce(stopParts[0])
      .mockReturnValueOnce(stopParts[1]).mockReturnValueOnce(stopParts[2]);
    mockSubscribeOilChangeSnapshots.mockReturnValueOnce(stopOilChanges[0])
      .mockReturnValueOnce(stopOilChanges[1]).mockReturnValueOnce(stopOilChanges[2]);
    const { unmount } = renderHook(() => useInspectionSyncRuntime(user));
    expect(mockLiveQuery).not.toHaveBeenCalled();
    mockIsVehicleSyncReady.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new CustomEvent('vehicle-sync-ready', { detail: { userId: user.uid } }));
    });
    expect(mockLiveQuery).toHaveBeenCalledOnce();
    act(() => identityObserver?.next('7:vehicle-cloud'));
    expect(mockSubscribeInspectionSnapshots).toHaveBeenCalledTimes(1);
    expect(mockSubscribeInspectionSnapshots).toHaveBeenLastCalledWith('user-1');

    act(() => identityObserver?.next('7:vehicle-cloud|8:vehicle-cloud-2'));
    expect(mockSubscribeInspectionSnapshots).toHaveBeenCalledTimes(2);
    expect(stopFirstMirror).toHaveBeenCalledOnce();
    expect(stopVehicleDocuments[0]).toHaveBeenCalledOnce();
    expect(stopFuelRecords[0]).toHaveBeenCalledOnce();
    expect(stopParts[0]).toHaveBeenCalledOnce();
    expect(stopOilChanges[0]).toHaveBeenCalledOnce();

    act(() => window.dispatchEvent(new Event('offline')));
    expect(stopSecondMirror).toHaveBeenCalledOnce();
    expect(stopVehicleDocuments[1]).toHaveBeenCalledOnce();
    expect(stopFuelRecords[1]).toHaveBeenCalledOnce();
    expect(stopParts[1]).toHaveBeenCalledOnce();
    expect(stopOilChanges[1]).toHaveBeenCalledOnce();
    act(() => window.dispatchEvent(new Event('online')));
    expect(mockSubscribeInspectionSnapshots).toHaveBeenCalledTimes(3);

    unmount();
    expect(stopThirdMirror).toHaveBeenCalledOnce();
    expect(stopVehicleDocuments[2]).toHaveBeenCalledOnce();
    expect(stopFuelRecords[2]).toHaveBeenCalledOnce();
    expect(stopParts[2]).toHaveBeenCalledOnce();
    expect(stopOilChanges[2]).toHaveBeenCalledOnce();
    expect(identityUnsubscribe).toHaveBeenCalled();
  });
});
