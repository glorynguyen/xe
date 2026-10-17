import { describe, test, expect, vi } from 'vitest';

const { mockIndexedDBProvider, firestoreConstructor } = vi.hoisted(() => ({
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

vi.mock('./FirestoreVehicleDocumentProvider', () => ({
  FirestoreVehicleDocumentProvider: class {
    uid: string;
    constructor(uid: string) {
      firestoreConstructor(uid);
      this.uid = uid;
    }
  },
}));

import { getVehicleDocumentProvider } from './VehicleDocumentRepository';
import { FirestoreVehicleDocumentProvider } from './FirestoreVehicleDocumentProvider';
import { User } from '../../types';

describe('VehicleDocumentRepository - getVehicleDocumentProvider', () => {
  const mockUser = { uid: 'user123', email: 'test@test.com' } as User;

  test('returns the local provider when signed out', () => {
    expect(getVehicleDocumentProvider(null, false)).toBe(mockIndexedDBProvider);
  });

  test('returns the local provider when signed in but offline', () => {
    expect(getVehicleDocumentProvider(mockUser, true)).toBe(mockIndexedDBProvider);
  });

  test('returns a Firestore provider scoped to the user when signed in and online', () => {
    const provider = getVehicleDocumentProvider(mockUser, false);
    expect(provider).toBeInstanceOf(FirestoreVehicleDocumentProvider);
    expect(firestoreConstructor).toHaveBeenCalledWith('user123');
  });

  test('reuses the same local provider instance', () => {
    expect(getVehicleDocumentProvider(null, true)).toBe(getVehicleDocumentProvider(null, false));
  });
});
