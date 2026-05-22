import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockSubscribe = vi.hoisted(() => vi.fn());
const mockMaintenanceRecordsTable = vi.hoisted(() => ({
    toCollection: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    equals: vi.fn().mockReturnThis(),
    and: vi.fn().mockReturnThis(),
    reverse: vi.fn().mockReturnThis(),
    sortBy: vi.fn().mockResolvedValue([]),
    add: vi.fn().mockResolvedValue(1),
    update: vi.fn().mockResolvedValue(1),
    delete: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('dexie', () => ({
    liveQuery: vi.fn((fn) => {
        fn();
        return { subscribe: mockSubscribe };
    }),
}));

vi.mock('../localDb', () => ({
    maintenanceRecordsTable: mockMaintenanceRecordsTable,
}));

import { IndexedDBMaintenanceRecordProvider } from './IndexedDBMaintenanceRecordProvider';

describe('IndexedDBMaintenanceRecordProvider', () => {
    let provider: IndexedDBMaintenanceRecordProvider;

    beforeEach(() => {
        vi.clearAllMocks();
        mockSubscribe.mockReturnValue({ unsubscribe: vi.fn() });
        provider = new IndexedDBMaintenanceRecordProvider();
    });

    describe('getMaintenanceRecords', () => {
        test('returns unsubscribe function', () => {
            const onUpdate = vi.fn();
            const unsub = provider.getMaintenanceRecords(onUpdate);
            expect(typeof unsub).toBe('function');
        });

        test('unsubscribe calls subscription.unsubscribe', () => {
            const mockUnsub = vi.fn();
            mockSubscribe.mockReturnValue({ unsubscribe: mockUnsub });

            const onUpdate = vi.fn();
            const unsub = provider.getMaintenanceRecords(onUpdate);
            unsub();

            expect(mockUnsub).toHaveBeenCalled();
        });

        test('filters by vehicleId when provided', () => {
            provider.getMaintenanceRecords(vi.fn(), '5');
            expect(mockMaintenanceRecordsTable.where).toHaveBeenCalledWith('vehicleId');
            expect(mockMaintenanceRecordsTable.equals).toHaveBeenCalledWith(5);
        });

        test('uses toCollection when no vehicleId', () => {
            provider.getMaintenanceRecords(vi.fn());
            expect(mockMaintenanceRecordsTable.toCollection).toHaveBeenCalled();
        });
    });

    describe('addMaintenanceRecord', () => {
        test('adds record with correct data', async () => {
            await provider.addMaintenanceRecord({
                vehicleId: '5',
                reminderTypeId: 'oil-change',
                date: new Date('2024-01-01'),
                odometer: 50000,
                cost: 45.99,
                currency: 'USD',
                serviceProviderName: 'Honda Service Center',
                serviceProviderPhone: '+84 90 123 4567',
                serviceProviderAddress: '123 Nguyen Trai',
                warrantyUntilDate: new Date('2027-01-01'),
                warrantyUntilOdometer: 60000,
                notes: 'Regular service',
            });

            expect(mockMaintenanceRecordsTable.add).toHaveBeenCalledWith(expect.objectContaining({
                vehicleId: 5,
                reminderTypeId: 'oil-change',
                odometer: 50000,
                cost: 45.99,
                currency: 'USD',
                serviceProviderName: 'Honda Service Center',
                serviceProviderPhone: '+84 90 123 4567',
                serviceProviderAddress: '123 Nguyen Trai',
                warrantyUntilDate: new Date('2027-01-01'),
                warrantyUntilOdometer: 60000,
                notes: 'Regular service',
                createdAt: expect.any(Date),
            }));
        });

        test('throws for invalid vehicleId', async () => {
            await expect(provider.addMaintenanceRecord({
                vehicleId: 'invalid',
                reminderTypeId: 'oil-change',
                date: new Date(),
                odometer: 50000,
            })).rejects.toThrow('Invalid vehicle ID');
        });
    });

    describe('updateMaintenanceRecord', () => {
        test('updates record by numeric ID', async () => {
            await provider.updateMaintenanceRecord('10', { odometer: 55000 });

            expect(mockMaintenanceRecordsTable.update).toHaveBeenCalledWith(10, expect.objectContaining({
                odometer: 55000,
            }));
        });

        test('throws for invalid record ID', async () => {
            await expect(provider.updateMaintenanceRecord('invalid', { odometer: 55000 }))
                .rejects.toThrow('Invalid record ID');
        });

        test('converts vehicleId to number', async () => {
            await provider.updateMaintenanceRecord('10', { vehicleId: '7' });

            expect(mockMaintenanceRecordsTable.update).toHaveBeenCalledWith(10, expect.objectContaining({
                vehicleId: 7,
            }));
        });

        test('throws for invalid vehicleId in updates', async () => {
            await expect(provider.updateMaintenanceRecord('10', { vehicleId: 'bad' }))
                .rejects.toThrow('Invalid vehicle ID');
        });
    });

    describe('deleteMaintenanceRecord', () => {
        test('deletes record by numeric ID', async () => {
            await provider.deleteMaintenanceRecord('10');
            expect(mockMaintenanceRecordsTable.delete).toHaveBeenCalledWith(10);
        });

        test('throws for invalid record ID', async () => {
            await expect(provider.deleteMaintenanceRecord('invalid'))
                .rejects.toThrow('Invalid record ID');
        });
    });

    describe('getLastMaintenanceRecord', () => {
        test('queries by vehicleId and reminderTypeId', async () => {
            mockMaintenanceRecordsTable.sortBy.mockResolvedValue([]);

            const result = await provider.getLastMaintenanceRecord('5', 'oil-change');

            expect(mockMaintenanceRecordsTable.where).toHaveBeenCalledWith('vehicleId');
            expect(mockMaintenanceRecordsTable.equals).toHaveBeenCalledWith(5);
            expect(result).toBeNull();
        });

        test('returns mapped record when found', async () => {
            mockMaintenanceRecordsTable.sortBy.mockResolvedValue([{
                id: 1,
                vehicleId: 5,
                reminderTypeId: 'oil-change',
                date: new Date('2024-01-01'),
                odometer: 50000,
                cost: 45,
                currency: 'USD',
                notes: 'test',
                createdAt: new Date(),
            }]);

            const result = await provider.getLastMaintenanceRecord('5', 'oil-change');
            expect(result).toEqual(expect.objectContaining({
                id: '1',
                vehicleId: '5',
                reminderTypeId: 'oil-change',
                odometer: 50000,
            }));
        });
    });
});
