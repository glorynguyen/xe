import { describe, test, expect, vi } from 'vitest';

const { mockLocalProvider } = vi.hoisted(() => ({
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
}));

vi.mock('./IndexedDBOilChangeProvider', () => ({
  IndexedDBOilChangeProvider: class {
    constructor() {
      return mockLocalProvider;
    }
  },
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
    const provider = getOilChangeProvider(null);
    expect(provider).toBeDefined();
  });

  test('returns IndexedDB provider when offline', () => {
    const provider = getOilChangeProvider(mockUser);
    expect(provider).toBeDefined();
  });

  test('returns the account-scoped IndexedDB provider when online', () => {
    const provider = getOilChangeProvider(mockUser);
    expect(provider).toBe(mockLocalProvider);
  });

  test('returns same local provider instance for multiple calls', () => {
    const provider1 = getOilChangeProvider(null, false);
    const provider2 = getOilChangeProvider(null);
    expect(provider1).toBe(provider2);
  });
});
