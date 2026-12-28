import { describe, test, expect, vi } from 'vitest';

const { mockLocalProvider } = vi.hoisted(() => ({
  mockLocalProvider: {
    getOilChanges: vi.fn(),
    addOilChange: vi.fn(),
    updateOilChange: vi.fn(),
    deleteOilChange: vi.fn(),
    getLastOilChange: vi.fn(),
  },
}));

vi.mock('./IndexedDBOilChangeProvider', () => ({
  IndexedDBOilChangeProvider: class {
    constructor() { return mockLocalProvider; }
  },
}));

import { getOilChangeProvider } from './OilChangeRepository';
import type { User } from '../../types';

describe('OilChangeRepository - getOilChangeProvider', () => {
  const mockUser: User = {
    uid: 'user123',
    email: 'test@test.com',
    displayName: 'Test User',
  } as User;

  test('returns the local provider while signed out', () => {
    expect(getOilChangeProvider(null)).toBe(mockLocalProvider);
  });

  test('returns the account-scoped Dexie provider while authenticated', () => {
    expect(getOilChangeProvider(mockUser)).toBe(mockLocalProvider);
  });

  test('does not change providers based on connectivity', () => {
    expect(getOilChangeProvider(mockUser)).toBe(getOilChangeProvider(mockUser));
  });
});
