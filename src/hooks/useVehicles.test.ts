import { renderHook, waitFor } from '@testing-library/react';
import { useVehicles } from './useVehicles';
import { useAuth } from '../contexts/AuthContext';
import { getVehicleProvider } from '../services/providers/VehicleRepository';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../services/providers/FirestoreVehicleProvider', () => ({ FirestoreVehicleProvider: class { getVehicles = vi.fn(() => vi.fn()); } }));
vi.mock('../services/syncOutboxWorker', () => ({ processVehicleSyncOutbox: vi.fn().mockResolvedValue({ completed: 0 }) }));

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
    (useAuth as any).mockReturnValue({ user: null });
    (getVehicleProvider as any).mockReturnValue(mockProvider);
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
