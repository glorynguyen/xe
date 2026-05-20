import { describe, test, expect, vi, beforeEach } from 'vitest';

const { mockLocalProvider, mockFirestoreProvider } = vi.hoisted(() => ({
    mockLocalProvider: {
        getMaintenanceRecords: vi.fn(),
        addMaintenanceRecord: vi.fn(),
        updateMaintenanceRecord: vi.fn(),
        deleteMaintenanceRecord: vi.fn(),
        getLastMaintenanceRecord: vi.fn(),
    },
    mockFirestoreProvider: {
        getMaintenanceRecords: vi.fn(),
        addMaintenanceRecord: vi.fn(),
        updateMaintenanceRecord: vi.fn(),
        deleteMaintenanceRecord: vi.fn(),
        getLastMaintenanceRecord: vi.fn(),
    },
}));

vi.mock('./IndexedDBMaintenanceRecordProvider', () => ({
    IndexedDBMaintenanceRecordProvider: class { constructor() { return mockLocalProvider; } },
}));

vi.mock('./FirestoreMaintenanceRecordProvider', () => ({
    FirestoreMaintenanceRecordProvider: class { constructor() { return mockFirestoreProvider; } },
}));

import { getMaintenanceRecordProvider, MaintenanceRecordRepository } from './MaintenanceRecordRepository';
import { IMaintenanceRecordProvider, MaintenanceRecordData } from './types';
import { MaintenanceRecord, User } from '../../types';

describe('getMaintenanceRecordProvider', () => {
    const mockUser: User = {
        uid: 'user123',
        email: 'test@test.com',
        displayName: 'Test User',
    } as User;

    test('returns IndexedDB provider when user is null', () => {
        const provider = getMaintenanceRecordProvider(null, false);
        expect(provider).toBeDefined();
    });

    test('returns IndexedDB provider when offline', () => {
        const provider = getMaintenanceRecordProvider(mockUser, true);
        expect(provider).toBeDefined();
    });

    test('returns Firestore provider when user is logged in and online', () => {
        const provider = getMaintenanceRecordProvider(mockUser, false);
        expect(provider).toBe(mockFirestoreProvider);
    });
});

describe('MaintenanceRecordRepository', () => {
    let mockProvider: IMaintenanceRecordProvider;
    let repository: MaintenanceRecordRepository;

    beforeEach(() => {
        mockProvider = {
            getMaintenanceRecords: vi.fn(() => vi.fn()),
            addMaintenanceRecord: vi.fn(() => Promise.resolve()),
            updateMaintenanceRecord: vi.fn(() => Promise.resolve()),
            deleteMaintenanceRecord: vi.fn(() => Promise.resolve()),
            getLastMaintenanceRecord: vi.fn(() => Promise.resolve(null)),
        };
        repository = new MaintenanceRecordRepository(mockProvider);
    });

    test('subscribe delegates to provider.getMaintenanceRecords', () => {
        const onUpdate = vi.fn();
        repository.subscribe(onUpdate, 'v1', 'rt1');
        expect(mockProvider.getMaintenanceRecords).toHaveBeenCalledWith(onUpdate, 'v1', 'rt1');
    });

    test('subscribe returns unsubscribe function', () => {
        const unsubscribe = vi.fn();
        vi.mocked(mockProvider.getMaintenanceRecords).mockReturnValue(unsubscribe);
        const result = repository.subscribe(vi.fn());
        expect(result).toBe(unsubscribe);
    });

    test('add delegates to provider.addMaintenanceRecord', async () => {
        const data: MaintenanceRecordData = {
            vehicleId: 'v1',
            reminderTypeId: 'oil-change',
            date: new Date(),
            odometer: 50000,
        };
        await repository.add(data);
        expect(mockProvider.addMaintenanceRecord).toHaveBeenCalledWith(data);
    });

    test('update delegates to provider.updateMaintenanceRecord', async () => {
        await repository.update('rec1', { odometer: 55000 });
        expect(mockProvider.updateMaintenanceRecord).toHaveBeenCalledWith('rec1', { odometer: 55000 });
    });

    test('delete delegates to provider.deleteMaintenanceRecord', async () => {
        await repository.delete('rec1');
        expect(mockProvider.deleteMaintenanceRecord).toHaveBeenCalledWith('rec1');
    });

    test('getLastRecord delegates to provider.getLastMaintenanceRecord', async () => {
        const mockRecord: MaintenanceRecord = {
            id: 'rec1',
            vehicleId: 'v1',
            userId: 'user1',
            reminderTypeId: 'oil-change',
            date: new Date(),
            odometer: 50000,
            createdAt: new Date(),
        };
        vi.mocked(mockProvider.getLastMaintenanceRecord).mockResolvedValue(mockRecord);

        const result = await repository.getLastRecord('v1', 'oil-change');
        expect(mockProvider.getLastMaintenanceRecord).toHaveBeenCalledWith('v1', 'oil-change');
        expect(result).toBe(mockRecord);
    });

    test('getLastRecord returns null when no record found', async () => {
        const result = await repository.getLastRecord('v1', 'oil-change');
        expect(result).toBeNull();
    });
});
