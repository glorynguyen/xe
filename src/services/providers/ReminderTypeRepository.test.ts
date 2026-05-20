import { describe, test, expect, vi, beforeEach } from 'vitest';

const { mockLocalProvider, mockFirestoreProvider } = vi.hoisted(() => ({
    mockLocalProvider: {
        getReminderTypes: vi.fn(),
        getAll: vi.fn(() => Promise.resolve([])),
        getById: vi.fn(() => Promise.resolve(null)),
        create: vi.fn(() => Promise.resolve('new-id')),
        update: vi.fn(() => Promise.resolve()),
        delete: vi.fn(() => Promise.resolve()),
    },
    mockFirestoreProvider: {
        getReminderTypes: vi.fn(),
        getAll: vi.fn(() => Promise.resolve([])),
        getById: vi.fn(() => Promise.resolve(null)),
        create: vi.fn(() => Promise.resolve('new-id')),
        update: vi.fn(() => Promise.resolve()),
        delete: vi.fn(() => Promise.resolve()),
    },
}));

vi.mock('./IndexedDBReminderTypeProvider', () => ({
    IndexedDBReminderTypeProvider: class { constructor() { return mockLocalProvider; } },
}));

vi.mock('./FirestoreReminderTypeProvider', () => ({
    FirestoreReminderTypeProvider: class { constructor() { return mockFirestoreProvider; } },
}));

import { getReminderTypeProvider, ReminderTypeRepository } from './ReminderTypeRepository';
import { IReminderTypeProvider } from './types';
import { ReminderType, User } from '../../types';
import { DEFAULT_REMINDER_TYPES } from '../defaults';

describe('getReminderTypeProvider', () => {
    const mockUser: User = {
        uid: 'user123',
        email: 'test@test.com',
        displayName: 'Test User',
    } as User;

    test('returns IndexedDB provider when user is null', () => {
        const provider = getReminderTypeProvider(null, false);
        expect(provider).toBeDefined();
    });

    test('returns IndexedDB provider when offline', () => {
        const provider = getReminderTypeProvider(mockUser, true);
        expect(provider).toBeDefined();
    });

    test('returns Firestore provider when user is logged in and online', () => {
        const provider = getReminderTypeProvider(mockUser, false);
        expect(provider).toBe(mockFirestoreProvider);
    });
});

describe('ReminderTypeRepository', () => {
    let mockProvider: IReminderTypeProvider;
    let repository: ReminderTypeRepository;

    beforeEach(() => {
        mockProvider = {
            getReminderTypes: vi.fn((onUpdate) => {
                onUpdate([]);
                return vi.fn();
            }),
            getAll: vi.fn(() => Promise.resolve([])),
            getById: vi.fn(() => Promise.resolve(null)),
            create: vi.fn(() => Promise.resolve('custom-type-id')),
            update: vi.fn(() => Promise.resolve()),
            delete: vi.fn(() => Promise.resolve()),
        };
        repository = new ReminderTypeRepository(mockProvider);
    });

    describe('subscribe', () => {
        test('merges default types when provider returns no defaults', () => {
            const onUpdate = vi.fn();
            vi.mocked(mockProvider.getReminderTypes).mockImplementation((cb: (types: ReminderType[]) => void) => {
                // Simulate Firestore case: returns only custom types
                cb([{ id: 'custom-1', name: 'Custom', icon: '⚙️', isCustom: true }]);
                return vi.fn();
            });

            repository.subscribe(onUpdate);

            expect(onUpdate).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({ id: 'oil-change' }),
                    expect.objectContaining({ id: 'custom-1' }),
                ])
            );
        });

        test('does not duplicate defaults when provider already includes them', () => {
            const onUpdate = vi.fn();
            vi.mocked(mockProvider.getReminderTypes).mockImplementation((cb: (types: ReminderType[]) => void) => {
                // Simulate IndexedDB case: returns all including defaults
                cb([...DEFAULT_REMINDER_TYPES]);
                return vi.fn();
            });

            repository.subscribe(onUpdate);

            const receivedTypes = onUpdate.mock.calls[0][0];
            expect(receivedTypes.length).toBe(DEFAULT_REMINDER_TYPES.length);
        });

        test('returns unsubscribe function', () => {
            const unsub = vi.fn();
            vi.mocked(mockProvider.getReminderTypes).mockReturnValue(unsub);
            const result = repository.subscribe(vi.fn());
            expect(result).toBe(unsub);
        });
    });

    describe('getAll', () => {
        test('merges defaults when provider returns only custom types', async () => {
            vi.mocked(mockProvider.getAll).mockResolvedValue([
                { id: 'custom-1', name: 'Custom', icon: '⚙️', isCustom: true }
            ]);

            const result = await repository.getAll();
            expect(result.length).toBe(DEFAULT_REMINDER_TYPES.length + 1);
            expect(result.find(t => t.id === 'oil-change')).toBeDefined();
            expect(result.find(t => t.id === 'custom-1')).toBeDefined();
        });

        test('does not duplicate defaults', async () => {
            vi.mocked(mockProvider.getAll).mockResolvedValue([...DEFAULT_REMINDER_TYPES]);

            const result = await repository.getAll();
            expect(result.length).toBe(DEFAULT_REMINDER_TYPES.length);
        });

        test('passes vehicleId filter', async () => {
            await repository.getAll('v1');
            expect(mockProvider.getAll).toHaveBeenCalledWith('v1');
        });
    });

    describe('getById', () => {
        test('returns default type without querying provider', async () => {
            const result = await repository.getById('oil-change');
            expect(result).toEqual(expect.objectContaining({ id: 'oil-change', name: 'Oil Change' }));
            expect(mockProvider.getById).not.toHaveBeenCalled();
        });

        test('queries provider for non-default types', async () => {
            const customType: ReminderType = { id: 'custom-1', name: 'Custom', icon: '⚙️', isCustom: true };
            vi.mocked(mockProvider.getById).mockResolvedValue(customType);

            const result = await repository.getById('custom-1');
            expect(mockProvider.getById).toHaveBeenCalledWith('custom-1');
            expect(result).toEqual(customType);
        });

        test('returns null for non-existent type', async () => {
            const result = await repository.getById('nonexistent');
            expect(result).toBeNull();
        });
    });

    describe('createCustomType', () => {
        test('creates a custom reminder type', async () => {
            const result = await repository.createCustomType('Air Filter', '🌬️');
            expect(mockProvider.create).toHaveBeenCalledWith({
                name: 'Air Filter',
                icon: '🌬️',
                isCustom: true,
                vehicleId: undefined,
                defaultIntervalKm: undefined,
                defaultIntervalDays: undefined,
            });
            expect(result).toBe('custom-type-id');
        });

        test('passes optional km and days', async () => {
            await repository.createCustomType('Custom', '⚙️', { km: 10000, days: 365 });
            expect(mockProvider.create).toHaveBeenCalledWith(expect.objectContaining({
                defaultIntervalKm: 10000,
                defaultIntervalDays: 365,
            }));
        });

        test('passes vehicleId option', async () => {
            await repository.createCustomType('Custom', '⚙️', { vehicleId: 'v1' });
            expect(mockProvider.create).toHaveBeenCalledWith(expect.objectContaining({
                vehicleId: 'v1',
            }));
        });
    });

    describe('update', () => {
        test('updates a custom type', async () => {
            await repository.update('custom-1', { name: 'Updated' });
            expect(mockProvider.update).toHaveBeenCalledWith('custom-1', { name: 'Updated' });
        });

        test('throws when trying to update a default type', async () => {
            await expect(repository.update('oil-change', { name: 'Modified' }))
                .rejects.toThrow('Cannot update default reminder types.');
        });
    });

    describe('delete', () => {
        test('deletes a custom type', async () => {
            await repository.delete('custom-1');
            expect(mockProvider.delete).toHaveBeenCalledWith('custom-1');
        });

        test('throws when trying to delete a default type', async () => {
            await expect(repository.delete('oil-change'))
                .rejects.toThrow('Cannot delete default reminder types.');
        });
    });
});
