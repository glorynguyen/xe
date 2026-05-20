import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockOilChangesTable = vi.hoisted(() => ({
    where: vi.fn().mockReturnThis(),
    equals: vi.fn().mockReturnThis(),
    reverse: vi.fn().mockReturnThis(),
    sortBy: vi.fn().mockResolvedValue([]),
    orderBy: vi.fn().mockReturnThis(),
    toArray: vi.fn().mockResolvedValue([]),
    add: vi.fn().mockResolvedValue(1),
    update: vi.fn().mockResolvedValue(1),
    delete: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../localDb', () => ({
    oilChangesTable: mockOilChangesTable,
}));

import { IndexedDBOilChangeProvider } from './IndexedDBOilChangeProvider';

describe('IndexedDBOilChangeProvider', () => {
    let provider: IndexedDBOilChangeProvider;

    beforeEach(() => {
        vi.clearAllMocks();
        provider = new IndexedDBOilChangeProvider();
    });

    describe('getOilChanges', () => {
        test('returns unsubscribe function', () => {
            const onUpdate = vi.fn();
            const unsubscribe = provider.getOilChanges(onUpdate);
            expect(typeof unsubscribe).toBe('function');
        });

        test('fetches and formats oil changes', async () => {
            mockOilChangesTable.toArray.mockResolvedValue([
                { id: 1, vehicleId: 5, date: new Date(), odometer: 10000, createdAt: new Date() },
            ]);

            const onUpdate = vi.fn();
            provider.getOilChanges(onUpdate);

            // Allow async to resolve
            await vi.waitFor(() => {
                expect(onUpdate).toHaveBeenCalled();
            });
        });

        test('filters by vehicleId when provided', async () => {
            mockOilChangesTable.sortBy.mockResolvedValue([
                { id: 1, vehicleId: 5, date: new Date(), odometer: 10000, createdAt: new Date() },
            ]);

            const onUpdate = vi.fn();
            provider.getOilChanges(onUpdate, '5');

            await vi.waitFor(() => {
                expect(mockOilChangesTable.where).toHaveBeenCalledWith('vehicleId');
                expect(mockOilChangesTable.equals).toHaveBeenCalledWith(5);
            });
        });

        test('unsubscribe removes subscriber', () => {
            const onUpdate = vi.fn();
            const unsub = provider.getOilChanges(onUpdate);
            unsub();
            // Should not throw
        });
    });

    describe('addOilChange', () => {
        test('adds oil change with converted vehicleId', async () => {
            await provider.addOilChange({
                vehicleId: '5',
                date: new Date('2024-01-01'),
                odometer: 10000,
            });

            expect(mockOilChangesTable.add).toHaveBeenCalledWith(expect.objectContaining({
                vehicleId: 5,
                odometer: 10000,
                createdAt: expect.any(Date),
            }));
        });
    });

    describe('updateOilChange', () => {
        test('updates oil change by numeric ID', async () => {
            await provider.updateOilChange('3', { odometer: 15000 });

            expect(mockOilChangesTable.update).toHaveBeenCalledWith(3, expect.objectContaining({
                odometer: 15000,
            }));
        });

        test('throws for invalid ID', async () => {
            await expect(provider.updateOilChange('invalid', { odometer: 15000 }))
                .rejects.toThrow('Invalid oilChangeId');
        });

        test('converts vehicleId to number in updates', async () => {
            await provider.updateOilChange('3', { vehicleId: '7' });

            expect(mockOilChangesTable.update).toHaveBeenCalledWith(3, expect.objectContaining({
                vehicleId: 7,
            }));
        });
    });

    describe('deleteOilChange', () => {
        test('deletes oil change by numeric ID', async () => {
            await provider.deleteOilChange('3');
            expect(mockOilChangesTable.delete).toHaveBeenCalledWith(3);
        });

        test('throws for invalid ID', async () => {
            await expect(provider.deleteOilChange('invalid'))
                .rejects.toThrow('Invalid oilChangeId');
        });
    });
});
