import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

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
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.clearAllMocks();
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        provider = new IndexedDBOilChangeProvider();
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
    });

    describe('getOilChanges', () => {
        test('returns unsubscribe function', () => {
            const onUpdate = vi.fn();
            const unsubscribe = provider.getOilChanges(onUpdate);
            expect(typeof unsubscribe).toBe('function');
        });

        test('fetches and formats oil changes', async () => {
            const date = new Date('2024-01-01');
            const createdAt = new Date('2024-01-02');
            mockOilChangesTable.toArray.mockResolvedValue([
                { id: 1, vehicleId: 5, date, odometer: 10000, notes: 'Synthetic oil', createdAt },
            ]);

            const onUpdate = vi.fn();
            provider.getOilChanges(onUpdate);

            // Allow async to resolve
            await vi.waitFor(() => {
                expect(onUpdate).toHaveBeenCalledWith([
                    expect.objectContaining({
                        id: '1',
                        vehicleId: 5,
                        date,
                        odometer: 10000,
                        notes: 'Synthetic oil',
                        createdAt,
                    }),
                ]);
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

        test('calling unsubscribe more than once is safe', () => {
            const onUpdate = vi.fn();
            const unsub = provider.getOilChanges(onUpdate);

            unsub();
            expect(() => unsub()).not.toThrow();
        });

        test('returns empty list and logs when loading oil changes fails', async () => {
            mockOilChangesTable.toArray.mockRejectedValueOnce(new Error('Dexie failed'));

            const onUpdate = vi.fn();
            provider.getOilChanges(onUpdate);

            await vi.waitFor(() => {
                expect(onUpdate).toHaveBeenCalledWith([]);
                expect(consoleErrorSpy).toHaveBeenCalledWith('Error loading local oil changes:', expect.any(Error));
            });
        });
    });

    describe('addOilChange', () => {
        test('adds oil change with converted vehicleId', async () => {
            const date = new Date('2024-01-01');
            await provider.addOilChange({
                vehicleId: '5',
                date,
                odometer: 10000,
                notes: 'First service',
            });

            expect(mockOilChangesTable.add).toHaveBeenCalledWith(expect.objectContaining({
                vehicleId: 5,
                date,
                odometer: 10000,
                notes: 'First service',
                createdAt: expect.any(Date),
            }));
        });
    });

    describe('updateOilChange', () => {
        test('updates oil change by numeric ID', async () => {
            const date = new Date('2024-02-01');
            await provider.updateOilChange('3', {
                date,
                odometer: 15000,
                notes: 'Updated notes',
            });

            expect(mockOilChangesTable.update).toHaveBeenCalledWith(3, expect.objectContaining({
                date,
                odometer: 15000,
                notes: 'Updated notes',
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

        test('does not include omitted optional fields in update payload', async () => {
            await provider.updateOilChange('3', {});

            expect(mockOilChangesTable.update).toHaveBeenCalledWith(3, {});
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

        test('notifies active subscribers using the current vehicle filter after delete', async () => {
            const firstRecord = { id: 1, vehicleId: 5, date: new Date('2024-01-01'), odometer: 10000, createdAt: new Date() };
            const secondRecord = { id: 2, vehicleId: 5, date: new Date('2024-02-01'), odometer: 15000, createdAt: new Date() };
            mockOilChangesTable.sortBy
                .mockResolvedValueOnce([firstRecord])
                .mockResolvedValueOnce([secondRecord]);

            const onUpdate = vi.fn();
            provider.getOilChanges(onUpdate, '5');

            await vi.waitFor(() => {
                expect(onUpdate).toHaveBeenCalledWith([
                    expect.objectContaining({ id: '1', odometer: 10000 }),
                ]);
            });

            onUpdate.mockClear();
            await provider.deleteOilChange('3');

            expect(mockOilChangesTable.delete).toHaveBeenCalledWith(3);
            expect(mockOilChangesTable.where).toHaveBeenCalledWith('vehicleId');
            expect(mockOilChangesTable.equals).toHaveBeenCalledWith(5);
            expect(onUpdate).toHaveBeenCalledWith([
                expect.objectContaining({ id: '2', odometer: 15000 }),
            ]);
        });

        test('uses empty subscriber payload when post-delete reload fails', async () => {
            mockOilChangesTable.sortBy
                .mockResolvedValueOnce([])
                .mockRejectedValueOnce(new Error('Reload failed'));

            const onUpdate = vi.fn();
            provider.getOilChanges(onUpdate, '5');

            await vi.waitFor(() => {
                expect(onUpdate).toHaveBeenCalledWith([]);
            });

            onUpdate.mockClear();
            await provider.deleteOilChange('3');

            expect(onUpdate).toHaveBeenCalledWith([]);
            expect(consoleErrorSpy).toHaveBeenCalledWith('Error loading local oil changes:', expect.any(Error));
        });
    });

    describe('getLastOilChange', () => {
        test('throws for invalid vehicleId', async () => {
            await expect(provider.getLastOilChange('invalid'))
                .rejects.toThrow('Invalid vehicleId');
        });

        test('returns null when there are no oil changes for vehicle', async () => {
            mockOilChangesTable.sortBy.mockResolvedValueOnce([]);

            await expect(provider.getLastOilChange('5')).resolves.toBeNull();
            expect(mockOilChangesTable.where).toHaveBeenCalledWith('vehicleId');
            expect(mockOilChangesTable.equals).toHaveBeenCalledWith(5);
        });

        test('returns latest oil change with string id and vehicleId', async () => {
            const date = new Date('2024-03-01');
            const createdAt = new Date('2024-03-02');
            mockOilChangesTable.sortBy.mockResolvedValueOnce([
                {
                    id: 9,
                    vehicleId: 5,
                    date,
                    odometer: 22000,
                    notes: 'Latest service',
                    createdAt,
                },
            ]);

            const result = await provider.getLastOilChange('5');

            expect(result).toEqual(expect.objectContaining({
                id: '9',
                vehicleId: '5',
                date,
                odometer: 22000,
                notes: 'Latest service',
                createdAt,
            }));
        });
    });
});
