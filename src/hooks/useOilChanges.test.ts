import { renderHook, waitFor } from '@testing-library/react';
import { useOilChanges } from './useOilChanges';
import { useAuth } from '../contexts/AuthContext';
import { getOilChangeProvider } from '../services/providers/OilChangeRepository';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

vi.mock('../services/providers/OilChangeRepository', () => ({
    getOilChangeProvider: vi.fn(),
}));

describe('useOilChanges', () => {
    const mockUnsubscribe = vi.fn();
    const mockProvider = {
        getOilChanges: vi.fn((cb) => {
            cb([{ id: 'o1', odometer: 1000 }]);
            return mockUnsubscribe;
        }),
        addOilChange: vi.fn(),
        updateOilChange: vi.fn(),
        deleteOilChange: vi.fn(),
        getLastOilChange: vi.fn(),
    };

    beforeEach(() => {
        vi.clearAllMocks();
        (useAuth as any).mockReturnValue({ user: null });
        (getOilChangeProvider as any).mockReturnValue(mockProvider);
    });

    test('should fetch oil changes on mount', async () => {
        const { result } = renderHook(() => useOilChanges('v1'));
        
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.oilChanges).toEqual([{ id: 'o1', odometer: 1000 }]);
    });

    test('should call provider for addOilChange', async () => {
        const { result } = renderHook(() => useOilChanges('v1'));
        const oilChangeData = { vehicleId: 'v1', odometer: 1500 };
        await result.current.addOilChange(oilChangeData as any);
        expect(mockProvider.addOilChange).toHaveBeenCalledWith(oilChangeData);
    });
});
