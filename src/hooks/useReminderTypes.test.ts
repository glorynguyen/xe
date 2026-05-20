import { renderHook, waitFor } from '@testing-library/react';
import { useReminderTypes } from './useReminderTypes';
import { useAuth } from '../contexts/AuthContext';
import { getReminderTypeProvider, ReminderTypeRepository } from '../services/providers/ReminderTypeRepository';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

vi.mock('../services/providers/ReminderTypeRepository', () => ({
    getReminderTypeProvider: vi.fn(),
    ReminderTypeRepository: vi.fn().mockImplementation(function() {
        return {
            subscribe: vi.fn((cb) => {
                cb([{ id: 'oil-change', name: 'Oil Change' }]);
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
        vi.mocked(getReminderTypeProvider).mockReturnValue({} as unknown as ReturnType<typeof getReminderTypeProvider>);
    });

    test('should fetch reminder types on mount', async () => {
        const { result } = renderHook(() => useReminderTypes());
        
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.reminderTypes).toEqual([{ id: 'oil-change', name: 'Oil Change' }]);
    });

    test('should fetch reminder types with vehicleId', async () => {
        renderHook(() => useReminderTypes('v1'));
        const mockRepo = vi.mocked(ReminderTypeRepository).mock.results[0].value as unknown as { subscribe: ReturnType<typeof vi.fn> };
        
        expect(mockRepo.subscribe).toHaveBeenCalledWith(expect.any(Function), 'v1');
    });

    test('should call repository for createCustomType with options', async () => {
        const { result } = renderHook(() => useReminderTypes());
        const mockRepo = vi.mocked(ReminderTypeRepository).mock.results[0].value as unknown as { createCustomType: ReturnType<typeof vi.fn> };
        
        const options = { km: 10000, days: 365, vehicleId: 'v1' };
        await result.current.createCustomType('Spark Plugs', '🔌', options);
        expect(mockRepo.createCustomType).toHaveBeenCalledWith('Spark Plugs', '🔌', options);
    });
});
