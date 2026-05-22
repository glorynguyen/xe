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

import { FirestoreOilChangeProvider } from './FirestoreOilChangeProvider';

describe('FirestoreOilChangeProvider', () => {
    let provider: FirestoreOilChangeProvider;

    beforeEach(() => {
        vi.clearAllMocks();
        provider = new FirestoreOilChangeProvider('user123');
    });

    test('throws error if no userId provided', () => {
        expect(() => new FirestoreOilChangeProvider('')).toThrow('FirestoreOilChangeProvider requires a user ID.');
    });

    describe('getOilChanges', () => {
        test('sets up onSnapshot listener and returns unsubscribe', () => {
            const mockUnsub = vi.fn();
            mockOnSnapshot.mockReturnValue(mockUnsub);

            const onUpdate = vi.fn();
            const unsub = provider.getOilChanges(onUpdate);

            expect(mockOnSnapshot).toHaveBeenCalled();
            expect(unsub).toBe(mockUnsub);
        });

        test('filters by vehicleId when provided', () => {
            mockOnSnapshot.mockReturnValue(vi.fn());

            provider.getOilChanges(vi.fn(), 'v1');

            // where should be called with vehicleId filter
            expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 'v1');
        });

        test('maps snapshot docs to OilChange objects', () => {
            mockOnSnapshot.mockImplementation((_q, callback) => {
                callback({
                    docs: [{
                        id: 'oc1',
                        data: () => ({
                            vehicleId: 'v1',
                            userId: 'user123',
                            odometer: 50000,
                            date: { toDate: () => new Date('2024-01-01') },
                            createdAt: { toDate: () => new Date('2024-01-01') },
                        }),
                    }],
                });
                return vi.fn();
            });

            const onUpdate = vi.fn();
            provider.getOilChanges(onUpdate);

            expect(onUpdate).toHaveBeenCalledWith([
                expect.objectContaining({
                    id: 'oc1',
                    vehicleId: 'v1',
                    odometer: 50000,
                }),
            ]);
        });

        test('uses fallback dates when snapshot timestamps are missing', () => {
            mockOnSnapshot.mockImplementation((_q, callback) => {
                callback({
                    docs: [{
                        id: 'oc-fallback',
                        data: () => ({
                            vehicleId: 'v1',
                            userId: 'user123',
                            odometer: 51000,
                        }),
                    }],
                });
                return vi.fn();
            });

            const onUpdate = vi.fn();
            provider.getOilChanges(onUpdate);

            const mappedRecord = onUpdate.mock.calls[0][0][0];
            expect(mappedRecord.date).toBeInstanceOf(Date);
            expect(mappedRecord.createdAt).toBeInstanceOf(Date);
        });
    });

    describe('addOilChange', () => {
        test('adds document with userId and timestamps', async () => {
            await provider.addOilChange({
                vehicleId: 'v1',
                date: new Date('2024-01-01'),
                odometer: 50000,
                notes: 'Regular service',
            });

            expect(mockAddDoc).toHaveBeenCalledWith('collection-ref', expect.objectContaining({
                vehicleId: 'v1',
                userId: 'user123',
                odometer: 50000,
                notes: 'Regular service',
            }));
        });
    });

    describe('updateOilChange', () => {
        test('updates oil change document', async () => {
            await provider.updateOilChange('oc1', { odometer: 55000 });

            expect(mockDoc).toHaveBeenCalled();
            expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
                odometer: 55000,
            }));
        });

        test('converts date to Timestamp when updating', async () => {
            const testDate = new Date('2024-06-15');
            await provider.updateOilChange('oc1', { date: testDate });

            expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
                date: expect.objectContaining({ seconds: expect.any(Number) }),
            }));
        });
    });

    describe('deleteOilChange', () => {
        test('deletes oil change document', async () => {
            await provider.deleteOilChange('oc1');
            expect(mockDeleteDoc).toHaveBeenCalled();
        });
    });

    describe('getLastOilChange', () => {
        test('returns null when no oil changes are found', async () => {
            mockGetDocs.mockResolvedValueOnce({ empty: true, docs: [] });

            const result = await provider.getLastOilChange('v1');

            expect(result).toBeNull();
            expect(mockWhere).toHaveBeenCalledWith('userId', '==', 'user123');
            expect(mockWhere).toHaveBeenCalledWith('vehicleId', '==', 'v1');
            expect(mockOrderBy).toHaveBeenCalledWith('date', 'desc');
            expect(mockLimit).toHaveBeenCalledWith(1);
        });

        test('returns mapped last oil change when found', async () => {
            const date = new Date('2024-04-01');
            const createdAt = new Date('2024-04-02');
            mockGetDocs.mockResolvedValueOnce({
                empty: false,
                docs: [{
                    id: 'oc-last',
                    data: () => ({
                        vehicleId: 'v1',
                        userId: 'user123',
                        odometer: 72000,
                        notes: 'Latest oil change',
                        date: { toDate: () => date },
                        createdAt: { toDate: () => createdAt },
                    }),
                }],
            });

            const result = await provider.getLastOilChange('v1');

            expect(result).toEqual(expect.objectContaining({
                id: 'oc-last',
                vehicleId: 'v1',
                userId: 'user123',
                odometer: 72000,
                notes: 'Latest oil change',
                date,
                createdAt,
            }));
        });

        test('uses fallback dates when Firestore timestamps are missing', async () => {
            mockGetDocs.mockResolvedValueOnce({
                empty: false,
                docs: [{
                    id: 'oc-fallback',
                    data: () => ({
                        vehicleId: 'v1',
                        userId: 'user123',
                        odometer: 73000,
                    }),
                }],
            });

            const result = await provider.getLastOilChange('v1');

            expect(result?.date).toBeInstanceOf(Date);
            expect(result?.createdAt).toBeInstanceOf(Date);
        });
    });
});
