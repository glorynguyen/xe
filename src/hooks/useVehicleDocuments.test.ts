import { renderHook, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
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

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: null } as unknown as ReturnType<typeof useAuth>);
    vi.mocked(getVehicleDocumentProvider).mockReturnValue(mockProvider as never);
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

    expect(getVehicleDocumentProvider).toHaveBeenCalledWith(user);
  });

  test('resubscribes when vehicleId changes', () => {
    const { rerender } = renderHook(({ id }) => useVehicleDocuments(id), {
      initialProps: { id: 'v1' },
    });

    rerender({ id: 'v2' });

    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mockProvider.getVehicleDocuments).toHaveBeenLastCalledWith(expect.any(Function), 'v2');
  });

  test('unsubscribes on unmount', () => {
    const { unmount } = renderHook(() => useVehicleDocuments());

    unmount();

    expect(mockUnsubscribe).toHaveBeenCalled();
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
