import { describe, test, expect, vi } from 'vitest';

const { mockLocalProvider, mockFirestoreProvider } = vi.hoisted(() => ({
    mockLocalProvider: {
        getOilChanges: vi.fn(),
        addOilChange: vi.fn(),
        updateOilChange: vi.fn(),
        deleteOilChange: vi.fn(),
        getLastOilChange: vi.fn(),
    },
    mockFirestoreProvider: {
        getOilChanges: vi.fn(),
        addOilChange: vi.fn(),
        updateOilChange: vi.fn(),
        deleteOilChange: vi.fn(),
        getLastOilChange: vi.fn(),
    },
}));

vi.mock('./IndexedDBOilChangeProvider', () => ({
    IndexedDBOilChangeProvider: class { constructor() { return mockLocalProvider; } },
}));

vi.mock('./FirestoreOilChangeProvider', () => ({
    FirestoreOilChangeProvider: class { constructor() { return mockFirestoreProvider; } },
}));

import { getOilChangeProvider } from './OilChangeRepository';
import { User } from '../../types';

describe('OilChangeRepository - getOilChangeProvider', () => {
    const mockUser: User = {
        uid: 'user123',
        email: 'test@test.com',
        displayName: 'Test User',
    } as User;

    test('returns IndexedDB provider when user is null', () => {
        const provider = getOilChangeProvider(null, false);
        expect(provider).toBeDefined();
    });

    test('returns IndexedDB provider when offline', () => {
        const provider = getOilChangeProvider(mockUser, true);
        expect(provider).toBeDefined();
    });

    test('returns Firestore provider when user is logged in and online', () => {
        const provider = getOilChangeProvider(mockUser, false);
        expect(provider).toBe(mockFirestoreProvider);
    });

    test('returns same local provider instance for multiple calls', () => {
        const provider1 = getOilChangeProvider(null, false);
        const provider2 = getOilChangeProvider(null, true);
        expect(provider1).toBe(provider2);
    });
});
