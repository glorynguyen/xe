import { vi, describe, test, expect, beforeEach } from 'vitest';

// Mocking before other imports to handle ESM hoisting issues
vi.mock('../services/localDb', () => ({
    oilChangesTable: {
        toArray: vi.fn()
    },
    maintenanceRecordsTable: {
        where: vi.fn(() => ({
            equals: vi.fn(() => ({
                toArray: vi.fn()
            }))
        })),
        bulkAdd: vi.fn()
    },
    reminderTypesTable: {
        get: vi.fn(),
        add: vi.fn()
    }
}));

vi.mock('../services/firebase', () => ({
    db: {}
}));

vi.mock('firebase/firestore', () => ({
    collection: vi.fn(),
    getDocs: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
    addDoc: vi.fn(),
    Timestamp: {
        now: vi.fn(() => ({ seconds: 0, nanoseconds: 0 }))
    }
}));

import { migrateOilChangesToMaintenanceRecords, migrateFirestoreOilChangesToMaintenanceRecords } from './migration';
import { oilChangesTable, maintenanceRecordsTable, reminderTypesTable } from '../services/localDb';
import { DEFAULT_REMINDER_TYPES } from '../services/defaults';
import { getDocs, addDoc } from 'firebase/firestore';

describe('Migration Utility', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('migrateOilChangesToMaintenanceRecords', () => {
        test('should seed default reminder types if they do not exist', async () => {
            (reminderTypesTable.get as any).mockResolvedValue(null);
            (oilChangesTable.toArray as any).mockResolvedValue([]);
            // Mock maintenanceRecordsTable.where('x').equals('y').toArray()
            const toArrayMock = vi.fn().mockResolvedValue([]);
            const equalsMock = vi.fn(() => ({ toArray: toArrayMock }));
            (maintenanceRecordsTable.where as any).mockReturnValue({ equals: equalsMock });

            await migrateOilChangesToMaintenanceRecords();

            expect(reminderTypesTable.add).toHaveBeenCalledTimes(DEFAULT_REMINDER_TYPES.length);
        });

        test('should migrate oil changes to maintenance records', async () => {
            (reminderTypesTable.get as any).mockResolvedValue({}); // Assume types exist
            
            const mockOilChanges = [
                { id: 1, vehicleId: 101, date: new Date(), odometer: 5000, notes: 'Test', createdAt: new Date() }
            ];
            (oilChangesTable.toArray as any).mockResolvedValue(mockOilChanges);
            
            const toArrayMock = vi.fn().mockResolvedValue([]);
            const equalsMock = vi.fn(() => ({ toArray: toArrayMock }));
            (maintenanceRecordsTable.where as any).mockReturnValue({ equals: equalsMock });

            await migrateOilChangesToMaintenanceRecords();

            expect(maintenanceRecordsTable.bulkAdd).toHaveBeenCalledWith(expect.arrayContaining([
                expect.objectContaining({
                    vehicleId: 101,
                    reminderTypeId: 'oil-change',
                    odometer: 5000
                })
            ]));
        });

        test('should not migrate if records already exist', async () => {
            (reminderTypesTable.get as any).mockResolvedValue({});
            
            const mockOilChanges = [{ id: 1, vehicleId: 101 }];
            (oilChangesTable.toArray as any).mockResolvedValue(mockOilChanges);
            
            const toArrayMock = vi.fn().mockResolvedValue([{ id: 99 }]); // Already exists
            const equalsMock = vi.fn(() => ({ toArray: toArrayMock }));
            (maintenanceRecordsTable.where as any).mockReturnValue({ equals: equalsMock });

            await migrateOilChangesToMaintenanceRecords();

            expect(maintenanceRecordsTable.bulkAdd).not.toHaveBeenCalled();
        });

        test('should handle errors gracefully', async () => {
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            (reminderTypesTable.get as any).mockRejectedValue(new Error('DB Error'));

            await migrateOilChangesToMaintenanceRecords();

            expect(consoleSpy).toHaveBeenCalledWith('Migration failed:', expect.any(Error));
            consoleSpy.mockRestore();
        });
    });

    describe('migrateFirestoreOilChangesToMaintenanceRecords', () => {
        const userId = 'user123';

        test('should return success if no oil changes found', async () => {
            (getDocs as any).mockResolvedValueOnce({ empty: true }); // oilChanges

            const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);

            expect(result.success).toBe(true);
            expect(result.migrated).toBe(0);
        });

        test('should migrate oil changes if not already present', async () => {
            const mockOilChangeDoc = {
                data: () => ({
                    vehicleId: 'v1',
                    date: { toDate: () => new Date(2026, 4, 1) },
                    odometer: 10000,
                    notes: 'Oil change'
                })
            };
            (getDocs as any)
                .mockResolvedValueOnce({ empty: false, docs: [mockOilChangeDoc], size: 1 }) // oilChanges
                .mockResolvedValueOnce({ docs: [] }); // existing maintenanceRecords

            const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);

            expect(result.success).toBe(true);
            expect(result.migrated).toBe(1);
            expect(addDoc).toHaveBeenCalled();
        });

        test('should skip if already migrated (signature match)', async () => {
            const date = new Date(2026, 4, 1);
            const mockOilChangeDoc = {
                data: () => ({
                    vehicleId: 'v1',
                    date: { toDate: () => date },
                    odometer: 10000
                })
            };
            const mockExistingRecordDoc = {
                data: () => ({
                    reminderTypeId: 'oil-change',
                    vehicleId: 'v1',
                    date: { toDate: () => date },
                    odometer: 10000
                })
            };

            (getDocs as any)
                .mockResolvedValueOnce({ empty: false, docs: [mockOilChangeDoc], size: 1 })
                .mockResolvedValueOnce({ docs: [mockExistingRecordDoc] });

            const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);

            expect(result.success).toBe(true);
            expect(result.migrated).toBe(0);
            expect(result.skipped).toBe(1);
            expect(addDoc).not.toHaveBeenCalled();
        });

        test('should handle other types of records in existing signatures', async () => {
             const date = new Date(2026, 4, 1);
             const mockOilChangeDoc = {
                 data: () => ({
                     vehicleId: 'v1',
                     date: { toDate: () => date },
                     odometer: 10000
                 })
             };
             const mockOtherRecordDoc = {
                 data: () => ({
                     reminderTypeId: 'tire-rotation',
                     vehicleId: 'v1',
                     date: { toDate: () => date },
                     odometer: 10000
                 })
             };
 
             (getDocs as any)
                 .mockResolvedValueOnce({ empty: false, docs: [mockOilChangeDoc], size: 1 })
                 .mockResolvedValueOnce({ docs: [mockOtherRecordDoc] });
 
             const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);
 
             expect(result.success).toBe(true);
             expect(result.migrated).toBe(1);
        });

        test('should handle date without toDate function', async () => {
            const date = new Date(2026, 4, 1);
            const mockOilChangeDoc = {
                data: () => ({
                    vehicleId: 'v1',
                    date: date,
                    odometer: 10000
                })
            };
            (getDocs as any)
                .mockResolvedValueOnce({ empty: false, docs: [mockOilChangeDoc], size: 1 })
                .mockResolvedValueOnce({ docs: [] });

            const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);
            expect(result.success).toBe(true);
            expect(result.migrated).toBe(1);
        });

        test('should handle errors', async () => {
            (getDocs as any).mockRejectedValue(new Error('Firestore Error'));

            const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);

            expect(result.success).toBe(false);
            expect(result.error).toBe('Firestore Error');
        });

        test('should handle nullish date', async () => {
            const mockOilChangeDoc = {
                data: () => ({
                    vehicleId: 'v1',
                    date: null,
                    odometer: 10000
                })
            };
            (getDocs as any)
                .mockResolvedValueOnce({ empty: false, docs: [mockOilChangeDoc], size: 1 })
                .mockResolvedValueOnce({ docs: [] });

            const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);
            expect(result.success).toBe(true);
            expect(result.migrated).toBe(1);
        });

        test('should handle nullish date in existing records', async () => {
            const date = new Date(2026, 4, 1);
            const mockOilChangeDoc = {
                data: () => ({
                    vehicleId: 'v1',
                    date: date,
                    odometer: 10000
                })
            };
            const mockExistingRecordDoc = {
                data: () => ({
                    reminderTypeId: 'oil-change',
                    vehicleId: 'v1',
                    date: null,
                    odometer: 10000
                })
            };

            (getDocs as any)
                .mockResolvedValueOnce({ empty: false, docs: [mockOilChangeDoc], size: 1 })
                .mockResolvedValueOnce({ docs: [mockExistingRecordDoc] });

            const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);

            expect(result.success).toBe(true);
            expect(result.migrated).toBe(1);
        });

        test('should handle non-Error catch block', async () => {
            (getDocs as any).mockRejectedValue('String error');
            const result = await migrateFirestoreOilChangesToMaintenanceRecords(userId);
            expect(result.success).toBe(false);
            expect(result.error).toBe('Unknown error');
        });
    });
});

