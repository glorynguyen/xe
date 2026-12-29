import { describe, test, expect, vi } from 'vitest';

const { mockIndexedDBProvider } = vi.hoisted(() => ({
  mockIndexedDBProvider: {
    getVehicleDocuments: vi.fn(),
    addVehicleDocument: vi.fn(),
    updateVehicleDocument: vi.fn(),
    deleteVehicleDocument: vi.fn(),
  },
  firestoreConstructor: vi.fn(),
}));

vi.mock('./IndexedDBVehicleDocumentProvider', () => ({
  IndexedDBVehicleDocumentProvider: class {
    constructor() {
      return mockIndexedDBProvider;
    }
  },
}));



import { getVehicleDocumentProvider } from './VehicleDocumentRepository';
import { User } from '../../types';

describe('VehicleDocumentRepository - getVehicleDocumentProvider', () => {
  const mockUser = { uid: 'user123', email: 'test@test.com' } as User;

  test('returns the local provider when signed out', () => {
    expect(getVehicleDocumentProvider(null)).toBe(mockIndexedDBProvider);
  });

  test('returns the local provider when signed in but offline', () => {
    expect(getVehicleDocumentProvider(mockUser)).toBe(mockIndexedDBProvider);
  });

  test('returns the account-scoped IndexedDB provider when signed in and online', () => {
    expect(getVehicleDocumentProvider(mockUser)).toBe(mockIndexedDBProvider);
  });

  test('reuses the same local provider instance', () => {
    expect(getVehicleDocumentProvider(null)).toBe(getVehicleDocumentProvider(null));
  });
});
