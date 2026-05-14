import { renderHook, waitFor } from '@testing-library/react';
import { useMaintenanceRecords } from './useMaintenanceRecords';
import { useAuth } from '../contexts/AuthContext';
import { getMaintenanceRecordProvider, MaintenanceRecordRepository } from '../services/providers/MaintenanceRecordRepository';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

const mockRepo = {
    subscribe: vi.fn((cb) => {
        cb([{ id: 'r1', odometer: 1000 }]);
        return vi.fn();
    }),
    add: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getLastRecord: vi.fn(),
};

vi.mock('../services/providers/MaintenanceRecordRepository', () => {
    return {
        getMaintenanceRecordProvider: vi.fn(),
        MaintenanceRecordRepository: vi.fn().mockImplementation(function() {
            return mockRepo;
        }),
    };
});

describe('useMaintenanceRecords', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (useAuth as any).mockReturnValue({ user: null });
        (getMaintenanceRecordProvider as any).mockReturnValue({});
    });

    const getMockRepo = () => (MaintenanceRecordRepository as any).mock.results[0].value;

    test('should fetch records on mount', async () => {
        const { result } = renderHook(() => useMaintenanceRecords('v1'));
        
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.maintenanceRecords).toEqual([{ id: 'r1', odometer: 1000 }]);
    });

    test('should call repository for addMaintenanceRecord', async () => {
        const { result } = renderHook(() => useMaintenanceRecords('v1'));
        const mockRepo = getMockRepo();
        
        const recordData = { vehicleId: 'v1', odometer: 1500 };
        await result.current.addMaintenanceRecord(recordData as any);
        expect(mockRepo.add).toHaveBeenCalledWith(recordData);
    });

    test('should call repository for updateMaintenanceRecord', async () => {
        const { result } = renderHook(() => useMaintenanceRecords('v1'));
        const mockRepo = getMockRepo();
        
        const updates = { odometer: 2000 };
        await result.current.updateMaintenanceRecord('r1', updates as any);
        expect(mockRepo.update).toHaveBeenCalledWith('r1', updates);
    });

    test('should call repository for deleteMaintenanceRecord', async () => {
        const { result } = renderHook(() => useMaintenanceRecords('v1'));
        const mockRepo = getMockRepo();
        
        await result.current.deleteMaintenanceRecord('r1');
        expect(mockRepo.delete).toHaveBeenCalledWith('r1');
    });

    test('should call repository for getLastMaintenanceRecord', async () => {
        const { result } = renderHook(() => useMaintenanceRecords('v1'));
        const mockRepo = getMockRepo();
        mockRepo.getLastRecord.mockResolvedValue({ id: 'r0', odometer: 500 });
        
        const lastRecord = await result.current.getLastMaintenanceRecord('v1', 'rt1');
        expect(mockRepo.getLastRecord).toHaveBeenCalledWith('v1', 'rt1');
        expect(lastRecord).toEqual({ id: 'r0', odometer: 500 });
    });

    test('should reset loading state when vehicleId changes', async () => {
        // Setup mock before hook is rendered
        let callback: any;
        const subscribeMock = vi.fn((cb) => {
            callback = cb;
            return vi.fn();
        });
        
        (MaintenanceRecordRepository as any).mockImplementationOnce(function() {
            return {
                subscribe: subscribeMock,
                add: vi.fn(),
                update: vi.fn(),
                delete: vi.fn(),
                getLastRecord: vi.fn(),
            };
        });

        const { result, rerender } = renderHook(({ vehicleId }) => useMaintenanceRecords(vehicleId), {
            initialProps: { vehicleId: 'v1' }
        });
        
        expect(result.current.loading).toBe(true);
        callback([{ id: 'r1' }]);
        await waitFor(() => expect(result.current.loading).toBe(false));
        
        rerender({ vehicleId: 'v2' });
        expect(result.current.loading).toBe(true);
        
        callback([{ id: 'r2' }]);
        await waitFor(() => expect(result.current.loading).toBe(false));
    });

    test('should handle online/offline status changes', async () => {
        renderHook(() => useMaintenanceRecords('v1'));
        
        // Initial call to getMaintenanceRecordProvider
        expect(getMaintenanceRecordProvider).toHaveBeenCalledWith(null, expect.any(Boolean));
        
        // Trigger offline
        vi.stubGlobal('navigator', { onLine: false });
        window.dispatchEvent(new Event('offline'));
        
        // Wait for rerender - but wait, how do we check if getMaintenanceRecordProvider was called again?
        // It's in useMemo dependency [user, isOffline]
        await waitFor(() => {
            expect(getMaintenanceRecordProvider).toHaveBeenCalledWith(null, true);
        });

        // Trigger online
        vi.stubGlobal('navigator', { onLine: true });
        window.dispatchEvent(new Event('online'));
        
        await waitFor(() => {
            expect(getMaintenanceRecordProvider).toHaveBeenCalledWith(null, false);
        });
    });
});
