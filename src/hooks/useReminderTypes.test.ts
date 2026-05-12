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
        (useAuth as any).mockReturnValue({ user: null });
        (getReminderTypeProvider as any).mockReturnValue({});
    });

    test('should fetch reminder types on mount', async () => {
        const { result } = renderHook(() => useReminderTypes());
        
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.reminderTypes).toEqual([{ id: 'oil-change', name: 'Oil Change' }]);
    });

    test('should call repository for createCustomType', async () => {
        const { result } = renderHook(() => useReminderTypes());
        const mockRepo = (ReminderTypeRepository as any).mock.results[0].value;
        
        await result.current.createCustomType('Spark Plugs', '🔌');
        expect(mockRepo.createCustomType).toHaveBeenCalledWith('Spark Plugs', '🔌', undefined);
    });
});
