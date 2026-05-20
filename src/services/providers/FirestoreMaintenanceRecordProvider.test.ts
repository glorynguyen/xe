import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockOnSnapshot = vi.hoisted(() => vi.fn());
const mockAddDoc = vi.hoisted(() => vi.fn().mockResolvedValue({ id: 'new-doc-id' }));
const mockUpdateDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockDeleteDoc = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockGetDocs = vi.hoisted(() => vi.fn().mockResolvedValue({ empty: true, docs: [] }));
const mockDoc = vi.hoisted(() => vi.fn().mockReturnValue({ id: 'doc-ref' }));
const mockCollection = vi.hoisted(() => vi.fn().mockReturnValue('collection-ref'));
const mockQuery = vi.hoisted(() => vi.fn().mockReturnValue('query-ref'));
const mockWhere = vi.hoisted(() => vi.fn().mockReturnValue('where-constraint'));
const mockOrderBy = vi.hoisted(() => vi.fn().mockReturnValue('orderBy-constraint'));
const mockLimit = vi.hoisted(() => vi.fn().mockReturnValue('limit-constraint'));

vi.mock('firebase/firestore', () => ({
    collection: (...args: unknown[]) => mockCollection(...args),
    addDoc: (...args: unknown[]) => mockAddDoc(...args),
    updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
    deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
    getDocs: (...args: unknown[]) => mockGetDocs(...args),
    doc: (...args: unknown[]) => mockDoc(...args),
    query: (...args: unknown[]) => mockQuery(...args),
    where: (...args: unknown[]) => mockWhere(...args),
    onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
    orderBy: (...args: unknown[]) => mockOrderBy(...args),
    limit: (...args: unknown[]) => mockLimit(...args),
    QueryConstraint: class {},
    Timestamp: {
        now: () => ({ seconds: 1000, nanoseconds: 0 }),
        fromDate: (d: Date) => ({ seconds: d.getTime() / 1000, nanoseconds: 0 }),
    },
}));

vi.mock('../firebase', () => ({
    db: {},
}));

vi.mock('../../utils/cleanData', () => ({
    cleanData: (data: unknown) => data,
}));

import { FirestoreMaintenanceRecordProvider } from './FirestoreMaintenanceRecordProvider';

describe('FirestoreMaintenanceRecordProvider', () => {
    let provider: FirestoreMaintenanceRecordProvider;

    beforeEach(() => {
        vi.clearAllMocks();
        provider = new FirestoreMaintenanceRecordProvider('user123');
    });

    test('throws error if no userId provided', () => {
        expect(() => new FirestoreMaintenanceRecordProvider('')).toThrow('FirestoreMaintenanceRecordProvider requires a user ID.');
    });

    describe('getMaintenanceRecords', () => {
        test('sets up onSnapshot listener and returns unsubscribe', () => {
            const mockUnsub = vi.fn();
            mockOnSnapshot.mockReturnValue(mockUnsub);

            const onUpdate = vi.fn();
            const unsub = provider.getMaintenanceRecords(onUpdate);

            expect(mockOnSnapshot).toHaveBeenCalled();
            expect(unsub).toBe(mockUnsub);
        });

        test('applies vehicleId filter when provided', () => {
            mockOnSnapshot.mockReturnValue(vi.fn());

            provider.getMaintenanceRecords(vi.fn(), 'v1');

            expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 'v1');
        });

        test('applies reminderTypeId filter when provided', () => {
            mockOnSnapshot.mockReturnValue(vi.fn());

            provider.getMaintenanceRecords(vi.fn(), undefined, 'oil-change');

            expect(mockWhere).toHaveBeenCalledWith('reminderTypeId', '==', 'oil-change');
        });

        test('maps snapshot docs to MaintenanceRecord objects', () => {
            mockOnSnapshot.mockImplementation((_q, callback) => {
                callback({
                    docs: [{
                        id: 'rec1',
                        data: () => ({
                            vehicleId: 'v1',
                            userId: 'user123',
                            reminderTypeId: 'oil-change',
                            odometer: 50000,
                            cost: 45.99,
                            currency: 'USD',
                            date: { toDate: () => new Date('2024-01-01') },
                            createdAt: { toDate: () => new Date('2024-01-01') },
                            receiptPhotos: [],
                        }),
                    }],
                });
                return vi.fn();
            });

            const onUpdate = vi.fn();
            provider.getMaintenanceRecords(onUpdate);

            expect(onUpdate).toHaveBeenCalledWith([
                expect.objectContaining({
                    id: 'rec1',
                    vehicleId: 'v1',
                    reminderTypeId: 'oil-change',
                    odometer: 50000,
                    cost: 45.99,
                }),
            ]);
        });
    });

    describe('addMaintenanceRecord', () => {
        test('adds document with userId and timestamp', async () => {
            await provider.addMaintenanceRecord({
                vehicleId: 'v1',
                reminderTypeId: 'oil-change',
                date: new Date('2024-01-01'),
                odometer: 50000,
                cost: 45.99,
                currency: 'USD',
            });

            expect(mockAddDoc).toHaveBeenCalledWith('collection-ref', expect.objectContaining({
                vehicleId: 'v1',
                reminderTypeId: 'oil-change',
                userId: 'user123',
                odometer: 50000,
                cost: 45.99,
            }));
        });
    });

    describe('updateMaintenanceRecord', () => {
        test('updates document', async () => {
            await provider.updateMaintenanceRecord('rec1', { odometer: 55000 });

            expect(mockDoc).toHaveBeenCalled();
            expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
                odometer: 55000,
            }));
        });
    });

    describe('deleteMaintenanceRecord', () => {
        test('deletes document', async () => {
            await provider.deleteMaintenanceRecord('rec1');
            expect(mockDeleteDoc).toHaveBeenCalled();
        });
    });

    describe('getLastMaintenanceRecord', () => {
        test('returns null when no records found', async () => {
            mockGetDocs.mockResolvedValue({ empty: true, docs: [] });

            const result = await provider.getLastMaintenanceRecord('v1', 'oil-change');
            expect(result).toBeNull();
        });

        test('returns mapped record when found', async () => {
            mockGetDocs.mockResolvedValue({
                empty: false,
                docs: [{
                    id: 'rec1',
                    data: () => ({
                        vehicleId: 'v1',
                        userId: 'user123',
                        reminderTypeId: 'oil-change',
                        odometer: 50000,
                        date: { toDate: () => new Date('2024-01-01') },
                        createdAt: { toDate: () => new Date('2024-01-01') },
                        receiptPhotos: [],
                    }),
                }],
            });

            const result = await provider.getLastMaintenanceRecord('v1', 'oil-change');

            expect(result).toEqual(expect.objectContaining({
                id: 'rec1',
                vehicleId: 'v1',
                reminderTypeId: 'oil-change',
                odometer: 50000,
            }));
        });
    });
});
