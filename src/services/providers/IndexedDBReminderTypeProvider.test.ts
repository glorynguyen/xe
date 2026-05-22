import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

const mockSubscribe = vi.hoisted(() => vi.fn());
const mockReminderTypesTable = vi.hoisted(() => ({
    toArray: vi.fn().mockResolvedValue([]),
    get: vi.fn().mockResolvedValue(null),
    add: vi.fn().mockResolvedValue('new-id'),
    update: vi.fn().mockResolvedValue(1),
    delete: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('dexie', () => ({
    liveQuery: vi.fn((producer: () => unknown) => {
        producer();
        return {
        subscribe: mockSubscribe,
        };
    }),
}));

vi.mock('../localDb', () => ({
    reminderTypesTable: mockReminderTypesTable,
}));

import { IndexedDBReminderTypeProvider } from './IndexedDBReminderTypeProvider';

describe('IndexedDBReminderTypeProvider', () => {
    let provider: IndexedDBReminderTypeProvider;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.clearAllMocks();
        mockSubscribe.mockReturnValue({ unsubscribe: vi.fn() });
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        provider = new IndexedDBReminderTypeProvider();
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
    });

    describe('getReminderTypes', () => {
        test('returns unsubscribe function', () => {
            const onUpdate = vi.fn();
            const unsub = provider.getReminderTypes(onUpdate);
            expect(typeof unsub).toBe('function');
        });

        test('calls subscription.unsubscribe on unsubscribe', () => {
            const mockUnsub = vi.fn();
            mockSubscribe.mockReturnValue({ unsubscribe: mockUnsub });

            const unsub = provider.getReminderTypes(vi.fn());
            unsub();

            expect(mockUnsub).toHaveBeenCalled();
        });

        test('maps live query results and filters by vehicleId', () => {
            const onUpdate = vi.fn();
            provider.getReminderTypes(onUpdate, '5');

            const subscriptionHandlers = mockSubscribe.mock.calls[0][0];
            subscriptionHandlers.next([
                { id: 'global', name: 'Global', icon: '🌐', isCustom: false },
                { id: 'vehicle-match', name: 'Vehicle Match', icon: '🔧', isCustom: true, vehicleId: 5 },
                { id: 'vehicle-other', name: 'Vehicle Other', icon: '⚙️', isCustom: true, vehicleId: 9 },
            ]);

            expect(onUpdate).toHaveBeenCalledWith([
                expect.objectContaining({ id: 'global', vehicleId: undefined }),
                expect.objectContaining({ id: 'vehicle-match', vehicleId: '5' }),
            ]);
        });

        test('maps live query results without vehicle filter', () => {
            const onUpdate = vi.fn();
            provider.getReminderTypes(onUpdate);

            const subscriptionHandlers = mockSubscribe.mock.calls[0][0];
            subscriptionHandlers.next([
                {
                    id: 'oil-change',
                    name: 'Oil Change',
                    icon: '🛢️',
                    isCustom: false,
                    defaultIntervalKm: 5000,
                    defaultIntervalDays: 180,
                },
            ]);

            expect(onUpdate).toHaveBeenCalledWith([
                expect.objectContaining({
                    id: 'oil-change',
                    name: 'Oil Change',
                    icon: '🛢️',
                    defaultIntervalKm: 5000,
                    defaultIntervalDays: 180,
                }),
            ]);
        });

        test('logs live query errors', () => {
            provider.getReminderTypes(vi.fn());

            const subscriptionHandlers = mockSubscribe.mock.calls[0][0];
            subscriptionHandlers.error(new Error('Live query failed'));

            expect(consoleErrorSpy).toHaveBeenCalledWith('Error observing reminder types:', expect.any(Error));
        });
    });

    describe('getAll', () => {
        test('returns all reminder types', async () => {
            mockReminderTypesTable.toArray.mockResolvedValue([
                { id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false },
                { id: 'custom-1', name: 'Custom', icon: '⚙️', isCustom: true },
            ]);

            const result = await provider.getAll();
            expect(result).toHaveLength(2);
            expect(result[0]).toEqual(expect.objectContaining({ id: 'oil-change' }));
        });

        test('filters by vehicleId when provided', async () => {
            mockReminderTypesTable.toArray.mockResolvedValue([
                { id: 'custom-1', name: 'Custom', icon: '⚙️', isCustom: true, vehicleId: 5 },
                { id: 'custom-2', name: 'Other', icon: '🔧', isCustom: true, vehicleId: 10 },
                { id: 'global', name: 'Global', icon: '🌐', isCustom: true }, // no vehicleId = global
            ]);

            const result = await provider.getAll('5');
            // Should include custom-1 (vehicleId matches) and global (no vehicleId)
            expect(result).toHaveLength(2);
        });
    });

    describe('getById', () => {
        test('returns type when found', async () => {
            mockReminderTypesTable.get.mockResolvedValue({
                id: 'oil-change',
                name: 'Oil Change',
                icon: '🛢️',
                isCustom: false,
            });

            const result = await provider.getById('oil-change');
            expect(result).toEqual(expect.objectContaining({ id: 'oil-change', name: 'Oil Change' }));
        });

        test('returns null when not found', async () => {
            mockReminderTypesTable.get.mockResolvedValue(null);
            const result = await provider.getById('nonexistent');
            expect(result).toBeNull();
        });
    });

    describe('create', () => {
        test('creates a new reminder type with generated ID', async () => {
            mockReminderTypesTable.get.mockResolvedValue(null);

            const result = await provider.create({
                name: 'Air Filter',
                icon: '🌬️',
                isCustom: true,
            });

            expect(result).toBe('air-filter');
            expect(mockReminderTypesTable.add).toHaveBeenCalledWith(expect.objectContaining({
                id: 'air-filter',
                name: 'Air Filter',
                icon: '🌬️',
                isCustom: true,
            }));
        });

        test('appends timestamp for duplicate custom IDs', async () => {
            mockReminderTypesTable.get.mockResolvedValue({ id: 'existing', name: 'Existing' });

            const result = await provider.create({
                name: 'Existing',
                icon: '⚙️',
                isCustom: true,
            });

            expect(result).toContain('existing-');
            expect(mockReminderTypesTable.add).toHaveBeenCalled();
        });

        test('returns existing ID for non-custom duplicate', async () => {
            mockReminderTypesTable.get.mockResolvedValue({ id: 'oil-change', name: 'Oil Change' });

            const result = await provider.create({
                name: 'Oil Change',
                icon: '🛢️',
                isCustom: false,
            });

            expect(result).toBe('oil-change');
            expect(mockReminderTypesTable.add).not.toHaveBeenCalled();
        });
    });

    describe('update', () => {
        test('updates reminder type', async () => {
            await provider.update('custom-1', { name: 'Updated' });
            expect(mockReminderTypesTable.update).toHaveBeenCalledWith('custom-1', { name: 'Updated' });
        });
    });

    describe('delete', () => {
        test('deletes reminder type', async () => {
            await provider.delete('custom-1');
            expect(mockReminderTypesTable.delete).toHaveBeenCalledWith('custom-1');
        });
    });
});
