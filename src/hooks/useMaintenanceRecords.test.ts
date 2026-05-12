import { renderHook, waitFor } from '@testing-library/react';
import { useMaintenanceRecords } from './useMaintenanceRecords';
import { useAuth } from '../contexts/AuthContext';
import { getMaintenanceRecordProvider, MaintenanceRecordRepository } from '../services/providers/MaintenanceRecordRepository';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

vi.mock('../services/providers/MaintenanceRecordRepository', () => ({
    getMaintenanceRecordProvider: vi.fn(),
    MaintenanceRecordRepository: vi.fn().mockImplementation(function() {
        return {
            subscribe: vi.fn((cb) => {
                cb([{ id: 'r1', odometer: 1000 }]);
                return vi.fn();
            }),
            add: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
            getLastRecord: vi.fn(),
        };
    }),
}));

describe('useMaintenanceRecords', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (useAuth as any).mockReturnValue({ user: null });
        (getMaintenanceRecordProvider as any).mockReturnValue({});
    });

    test('should fetch records on mount', async () => {
        const { result } = renderHook(() => useMaintenanceRecords('v1'));
        
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.maintenanceRecords).toEqual([{ id: 'r1', odometer: 1000 }]);
    });

    test('should call repository for addMaintenanceRecord', async () => {
        const { result } = renderHook(() => useMaintenanceRecords('v1'));
        const mockRepo = (MaintenanceRecordRepository as any).mock.results[0].value;
        
        const recordData = { vehicleId: 'v1', odometer: 1500 };
        await result.current.addMaintenanceRecord(recordData as any);
        expect(mockRepo.add).toHaveBeenCalledWith(recordData);
    });
});
