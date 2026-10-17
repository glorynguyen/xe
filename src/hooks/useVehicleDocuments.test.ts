import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { useVehicleDocuments } from './useVehicleDocuments';
import { useAuth } from '../contexts/AuthContext';
import { getVehicleDocumentProvider } from '../services/providers/VehicleDocumentRepository';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../services/providers/VehicleDocumentRepository', () => ({
  getVehicleDocumentProvider: vi.fn(),
}));

const documents = [{ id: 'd1', vehicleId: 'v1', title: 'Insurance' }];

describe('useVehicleDocuments', () => {
  const mockUnsubscribe = vi.fn();
  const mockProvider = {
    getVehicleDocuments: vi.fn((cb: (docs: unknown[]) => void) => {
      cb(documents);
      return mockUnsubscribe;
    }),
    addVehicleDocument: vi.fn(),
    updateVehicleDocument: vi.fn(),
    deleteVehicleDocument: vi.fn(),
  };
  const originalOnLine = navigator.onLine;

  const setOnline = (value: boolean) =>
    Object.defineProperty(navigator, 'onLine', { configurable: true, value });

  beforeEach(() => {
    vi.clearAllMocks();
    setOnline(true);
    vi.mocked(useAuth).mockReturnValue({ user: null } as unknown as ReturnType<typeof useAuth>);
    vi.mocked(getVehicleDocumentProvider).mockReturnValue(mockProvider as never);
  });

  afterEach(() => {
    setOnline(originalOnLine);
  });

  test('subscribes to documents and stops loading', async () => {
    const { result } = renderHook(() => useVehicleDocuments('v1'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.documents).toEqual(documents);
    expect(mockProvider.getVehicleDocuments).toHaveBeenCalledWith(expect.any(Function), 'v1');
  });

  test('passes the auth user and online state to the provider factory', () => {
    const user = { uid: 'u1' };
    vi.mocked(useAuth).mockReturnValue({ user } as unknown as ReturnType<typeof useAuth>);

    renderHook(() => useVehicleDocuments());

    expect(getVehicleDocumentProvider).toHaveBeenCalledWith(user, false);
  });

  test('starts in offline mode when the browser is offline', () => {
    setOnline(false);
    renderHook(() => useVehicleDocuments());
    expect(getVehicleDocumentProvider).toHaveBeenCalledWith(null, true);
  });

  test('switches provider when connectivity changes', () => {
    renderHook(() => useVehicleDocuments());

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(getVehicleDocumentProvider).toHaveBeenLastCalledWith(null, true);

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(getVehicleDocumentProvider).toHaveBeenLastCalledWith(null, false);
  });

  test('resubscribes when vehicleId changes', () => {
    const { rerender } = renderHook(({ id }) => useVehicleDocuments(id), {
      initialProps: { id: 'v1' },
    });

    rerender({ id: 'v2' });

    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockProvider.getVehicleDocuments).toHaveBeenLastCalledWith(expect.any(Function), 'v2');
  });

  test('unsubscribes and removes connectivity listeners on unmount', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderHook(() => useVehicleDocuments());

    unmount();

    expect(mockUnsubscribe).toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalledWith('online', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('offline', expect.any(Function));
    removeSpy.mockRestore();
  });

  test('delegates add, update and delete to the provider', async () => {
    const { result } = renderHook(() => useVehicleDocuments());
    const data = { vehicleId: 'v1', title: 'Registration' };

    await result.current.addDocument(data as never);
    await result.current.updateDocument('d1', { title: 'Renamed' } as never);
    await result.current.deleteDocument('d1');

    expect(mockProvider.addVehicleDocument).toHaveBeenCalledWith(data);
    expect(mockProvider.updateVehicleDocument).toHaveBeenCalledWith('d1', { title: 'Renamed' });
    expect(mockProvider.deleteVehicleDocument).toHaveBeenCalledWith('d1');
  });
});
