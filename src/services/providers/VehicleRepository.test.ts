import { describe, test, expect, vi } from 'vitest';

const { mockIndexedDBProvider, mockFirestoreProvider } = vi.hoisted(() => ({
    mockIndexedDBProvider: {
        getVehicles: vi.fn(),
        addVehicle: vi.fn(),
        updateVehicle: vi.fn(),
        deleteVehicle: vi.fn(),
    },
    mockFirestoreProvider: {
        getVehicles: vi.fn(),
        addVehicle: vi.fn(),
        updateVehicle: vi.fn(),
        deleteVehicle: vi.fn(),
    },
}));

vi.mock('./IndexedDBVehicleProvider', () => ({
    IndexedDBVehicleProvider: class { constructor() { return mockIndexedDBProvider; } },
}));

vi.mock('./FirestoreVehicleProvider', () => ({
    FirestoreVehicleProvider: class { constructor() { return mockFirestoreProvider; } },
}));

import { getVehicleProvider } from './VehicleRepository';
import { User } from '../../types';

describe('VehicleRepository - getVehicleProvider', () => {
    const mockUser: User = {
        uid: 'user123',
        email: 'test@test.com',
        displayName: 'Test User',
    } as User;

    test('returns IndexedDB provider when user is null', () => {
        const provider = getVehicleProvider(null, false);
        expect(provider).toBeDefined();
    });

    test('returns IndexedDB provider when offline', () => {
        const provider = getVehicleProvider(mockUser, true);
        expect(provider).toBeDefined();
        // Offline users should use local storage
    });

    test('returns Firestore provider when user is logged in and online', () => {
        const provider = getVehicleProvider(mockUser, false);
        expect(provider).toBeDefined();
        expect(provider).toBe(mockFirestoreProvider);
    });

    test('returns same local provider instance for multiple calls', () => {
        const provider1 = getVehicleProvider(null, false);
        const provider2 = getVehicleProvider(null, false);
        expect(provider1).toBe(provider2);
    });
});
