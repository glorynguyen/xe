import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockSubscribe = vi.hoisted(() => vi.fn());
const mockVehiclesTable = vi.hoisted(() => ({
    orderBy: vi.fn().mockReturnThis(),
    reverse: vi.fn().mockReturnThis(),
    toArray: vi.fn().mockResolvedValue([]),
    add: vi.fn().mockResolvedValue(1),
    update: vi.fn().mockResolvedValue(1),
    delete: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(null),
}));
const mockOilChangesTable = vi.hoisted(() => ({
    where: vi.fn().mockReturnThis(),
    equals: vi.fn().mockReturnThis(),
    delete: vi.fn().mockResolvedValue(0),
}));
const mockMaintenanceRecordsTable = vi.hoisted(() => ({
    where: vi.fn().mockReturnThis(),
    equals: vi.fn().mockReturnThis(),
    delete: vi.fn().mockResolvedValue(0),
}));

vi.mock('dexie', () => ({
    liveQuery: vi.fn(() => ({
        subscribe: mockSubscribe,
    })),
}));

vi.mock('../localDb', () => ({
    vehiclesTable: mockVehiclesTable,
    oilChangesTable: mockOilChangesTable,
    maintenanceRecordsTable: mockMaintenanceRecordsTable,
}));

import { IndexedDBVehicleProvider } from './IndexedDBVehicleProvider';

describe('IndexedDBVehicleProvider', () => {
    let provider: IndexedDBVehicleProvider;

    beforeEach(() => {
        vi.clearAllMocks();
        mockSubscribe.mockReturnValue({ unsubscribe: vi.fn() });
        provider = new IndexedDBVehicleProvider();
    });

    describe('getVehicles', () => {
        test('subscribes to live query and returns unsubscribe function', () => {
            const onUpdate = vi.fn();
            const unsubscribe = provider.getVehicles(onUpdate);

            expect(mockSubscribe).toHaveBeenCalled();
            expect(typeof unsubscribe).toBe('function');
        });

        test('unsubscribe function calls subscription.unsubscribe', () => {
            const mockUnsub = vi.fn();
            mockSubscribe.mockReturnValue({ unsubscribe: mockUnsub });

            const onUpdate = vi.fn();
            const unsubscribe = provider.getVehicles(onUpdate);
            unsubscribe();

            expect(mockUnsub).toHaveBeenCalled();
        });
    });

    describe('addVehicle', () => {
        test('adds a vehicle to the table', async () => {
            await provider.addVehicle({
                nickname: 'My Car',
                model: 'Toyota Camry',
                year: 2020,
                oilChangeIntervalKm: 5000,
                oilChangeIntervalDays: 180,
            });

            expect(mockVehiclesTable.add).toHaveBeenCalledWith(expect.objectContaining({
                nickname: 'My Car',
                model: 'Toyota Camry',
                year: 2020,
            }));
        });

        test('sets createdAt and updatedAt timestamps', async () => {
            await provider.addVehicle({ nickname: 'Test' });

            const addedData = mockVehiclesTable.add.mock.calls[0][0];
            expect(addedData.createdAt).toBeInstanceOf(Date);
            expect(addedData.updatedAt).toBeInstanceOf(Date);
        });
    });

    describe('updateVehicle', () => {
        test('updates vehicle by ID with updatedAt', async () => {
            await provider.updateVehicle('5', { nickname: 'Updated Name' });

            expect(mockVehiclesTable.update).toHaveBeenCalledWith(5, expect.objectContaining({
                nickname: 'Updated Name',
                updatedAt: expect.any(Date),
            }));
        });
    });

    describe('deleteVehicle', () => {
        test('does nothing for invalid vehicle ID', async () => {
            await provider.deleteVehicle('invalid');
            expect(mockVehiclesTable.delete).not.toHaveBeenCalled();
        });

        test('does nothing if vehicle not found', async () => {
            mockVehiclesTable.get.mockResolvedValue(null);
            await provider.deleteVehicle('5');
            expect(mockVehiclesTable.delete).not.toHaveBeenCalled();
        });

        test('deletes vehicle and related records', async () => {
            mockVehiclesTable.get.mockResolvedValue({ id: 5, nickname: 'Car' });

            await provider.deleteVehicle('5');

            expect(mockOilChangesTable.where).toHaveBeenCalledWith('vehicleId');
            expect(mockMaintenanceRecordsTable.where).toHaveBeenCalledWith('vehicleId');
            expect(mockVehiclesTable.delete).toHaveBeenCalledWith(5);
        });
    });
});
