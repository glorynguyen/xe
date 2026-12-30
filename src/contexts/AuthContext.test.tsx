import { useEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext';
import type { AuthUser } from '../types';

type AuthCallback = (user: unknown) => void;
type SnapshotCallback = (snapshot: unknown) => void;
type ErrorCallback = (error: Error) => void;

const mocks = vi.hoisted(() => ({
  authCallback: undefined as AuthCallback | undefined,
  listeners: [] as {
    path: string;
    options: { includeMetadataChanges?: boolean };
    next: SnapshotCallback;
    error: ErrorCallback;
    unsubscribe: ReturnType<typeof vi.fn>;
  }[],
}));

vi.mock('../services/firebase', () => ({
  auth: {},
  googleProvider: {},
  db: {},
  requestNotificationPermission: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: vi.fn((_auth: unknown, callback: AuthCallback) => {
    mocks.authCallback = callback;
    return vi.fn();
  }),
  signInWithPopup: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('firebase/firestore', () => {
  class Timestamp {
    constructor(
      private readonly seconds: number,
      private readonly nanoseconds: number,
    ) {}
    toDate() {
      return new Date(this.seconds * 1000 + this.nanoseconds / 1e6);
    }
  }
  return {
    Timestamp,
    doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
    getDoc: vi.fn(),
    setDoc: vi.fn(() => Promise.resolve()),
    serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
    onSnapshot: vi.fn(
      (
        ref: { path: string },
        options: { includeMetadataChanges?: boolean },
        next: SnapshotCallback,
        error: ErrorCallback,
      ) => {
        const unsubscribe = vi.fn();
        mocks.listeners.push({ path: ref.path, options, next, error, unsubscribe });
        return unsubscribe;
      },
    ),
  };
});

import { setDoc, Timestamp } from 'firebase/firestore';

const snapshot = (data: Record<string, unknown> | undefined, fromCache: boolean) => ({
  exists: () => data !== undefined,
  data: vi.fn((_options?: { serverTimestamps?: string }) => data),
  metadata: { fromCache },
});

const firebaseUser = (uid: string) => ({
  uid,
  email: `${uid}@example.com`,
  displayName: uid,
  photoURL: null,
});

type AuthValue = ReturnType<typeof useAuth>;
let latest: AuthValue;
let commits = 0;
const capture = (value: AuthValue) => {
  latest = value;
  commits += 1;
};

function Probe({ onValue }: { onValue: (value: AuthValue) => void }) {
  const value = useAuth();
  useEffect(() => onValue(value));
  return (
    <span data-testid="status">
      {value.profileStatus}:{value.profile?.role ?? 'none'}
    </span>
  );
}

const signIn = (uid: string) => act(() => mocks.authCallback?.(firebaseUser(uid)));
const lastListener = () => mocks.listeners[mocks.listeners.length - 1];

describe('AuthProvider profile listener', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authCallback = undefined;
    mocks.listeners = [];
    render(
      <AuthProvider>
        <Probe onValue={capture} />
      </AuthProvider>,
    );
  });

  test('stops auth loading immediately and waits for the profile', () => {
    signIn('alice');

    expect(latest.loading).toBe(false);
    expect(latest.user?.uid).toBe('alice');
    expect(screen.getByTestId('status').textContent).toBe('loading:none');
    expect(lastListener().path).toBe('users/alice');
  });

  test('treats a cached "does not exist" snapshot as still loading and skips the lastActiveAt write', () => {
    signIn('alice');
    act(() => lastListener().next(snapshot(undefined, true)));

    expect(screen.getByTestId('status').textContent).toBe('loading:none');
    expect(setDoc).not.toHaveBeenCalled();
  });

  test('resolves to the stored profile once the server responds', () => {
    signIn('alice');
    act(() => lastListener().next(snapshot(undefined, true)));
    act(() =>
      lastListener().next(
        snapshot(
          { role: 'admin', currency: 'EUR', distanceUnit: 'mi', createdAt: new Timestamp(1, 0) },
          false,
        ),
      ),
    );

    expect(screen.getByTestId('status').textContent).toBe('ready:admin');
    expect(latest.profile).toMatchObject({
      currency: 'EUR',
      distanceUnit: 'mi',
      createdAt: new Date(1000),
    });
  });

  test('uses defaults only when the server confirms there is no profile', () => {
    signIn('alice');
    act(() => lastListener().next(snapshot(undefined, false)));

    expect(screen.getByTestId('status').textContent).toBe('ready:user');
  });

  test('subscribes to metadata changes so a server-confirmed missing doc follows a cached one', () => {
    signIn('alice');
    // The SDK only delivers a fromCache-only flip when includeMetadataChanges is set.
    expect(lastListener().options).toEqual({ includeMetadataChanges: true });

    act(() => lastListener().next(snapshot(undefined, true)));
    expect(screen.getByTestId('status').textContent).toBe('loading:none');

    act(() => lastListener().next(snapshot(undefined, false)));
    expect(screen.getByTestId('status').textContent).toBe('ready:user');
    expect(setDoc).toHaveBeenCalledTimes(1);
  });

  test('accepts a cached profile document', () => {
    signIn('alice');
    act(() => lastListener().next(snapshot({ role: 'admin' }, true)));

    expect(screen.getByTestId('status').textContent).toBe('ready:admin');
  });

  test('writes lastActiveAt once, after the profile is known', () => {
    signIn('alice');
    act(() => lastListener().next(snapshot({ role: 'user' }, true)));
    act(() => lastListener().next(snapshot({ role: 'user' }, false)));

    expect(setDoc).toHaveBeenCalledTimes(1);
    expect(setDoc).toHaveBeenCalledWith(
      { path: 'users/alice' },
      { lastActiveAt: 'SERVER_TIMESTAMP' },
      { merge: true },
    );
  });

  test('moves to error when the listener fails', () => {
    signIn('alice');
    act(() => lastListener().error(new Error('permission-denied')));

    expect(screen.getByTestId('status').textContent).toBe('error:none');
  });

  test('keeps the same user object while the profile changes', () => {
    signIn('alice');
    const userBefore: AuthUser | null = latest.user;
    act(() => lastListener().next(snapshot({ role: 'user', currency: 'USD' }, false)));
    act(() => lastListener().next(snapshot({ role: 'user', currency: 'JPY' }, false)));

    expect(latest.profile?.currency).toBe('JPY');
    expect(latest.user).toBe(userBefore);
  });

  test('keeps the same profile object when a snapshot only changes metadata', () => {
    signIn('alice');
    const data = { role: 'user', currency: 'USD', createdAt: new Timestamp(5, 0) };
    act(() => lastListener().next(snapshot(data, true)));
    const profileBefore = latest.profile;
    act(() => lastListener().next(snapshot({ ...data, createdAt: new Timestamp(5, 0) }, false)));

    expect(latest.profile).toBe(profileBefore);
  });

  test('does not re-render consumers when only lastActiveAt changes', () => {
    signIn('alice');
    const data = { role: 'user', currency: 'USD' };
    act(() => lastListener().next(snapshot({ ...data, lastActiveAt: new Timestamp(1, 0) }, false)));
    const valueBefore = latest;
    const commitsBefore = commits;

    // Local estimate from the pending write, then the server-resolved timestamp.
    act(() => lastListener().next(snapshot({ ...data, lastActiveAt: new Timestamp(2, 0) }, true)));
    act(() => lastListener().next(snapshot({ ...data, lastActiveAt: new Timestamp(3, 0) }, false)));

    expect(commits).toBe(commitsBefore);
    expect(latest).toBe(valueBefore);
    expect(latest.profile).not.toHaveProperty('lastActiveAt');
  });

  test('reads pending server timestamps as estimates so createdAt never drops out', () => {
    signIn('alice');
    const snap = snapshot({ role: 'user', createdAt: new Timestamp(5, 0) }, false);
    act(() => lastListener().next(snap));

    expect(snap.data).toHaveBeenCalledWith({ serverTimestamps: 'estimate' });
    expect(latest.profile?.createdAt).toEqual(new Date(5000));
  });

  test("unsubscribes the previous user's listener on auth change", () => {
    signIn('alice');
    const aliceListener = lastListener();
    signIn('bob');

    expect(aliceListener.unsubscribe).toHaveBeenCalledTimes(1);
    expect(lastListener().path).toBe('users/bob');
    expect(latest.user?.uid).toBe('bob');
    expect(screen.getByTestId('status').textContent).toBe('loading:none');
  });

  test('ignores a queued profile snapshot after the same UID starts a new auth session', () => {
    signIn('alice');
    const staleListener = lastListener();
    signIn('alice');

    act(() => staleListener.next(snapshot({ role: 'admin', currency: 'EUR' }, false)));

    expect(latest.user?.uid).toBe('alice');
    expect(screen.getByTestId('status').textContent).toBe('loading:none');
    expect(setDoc).not.toHaveBeenCalled();
  });

  test('ignores a queued profile snapshot after switching to another account', () => {
    signIn('alice');
    const staleListener = lastListener();
    signIn('bob');

    act(() => staleListener.next(snapshot({ role: 'admin' }, false)));

    expect(latest.user?.uid).toBe('bob');
    expect(screen.getByTestId('status').textContent).toBe('loading:none');
    expect(setDoc).not.toHaveBeenCalled();
  });

  test('ignores a queued profile listener error after the auth session changes', () => {
    signIn('alice');
    const staleListener = lastListener();
    signIn('bob');

    act(() => staleListener.error(new Error('stale permission error')));

    expect(latest.user?.uid).toBe('bob');
    expect(screen.getByTestId('status').textContent).toBe('loading:none');
  });

  test('clears the profile and unsubscribes on sign-out', () => {
    signIn('alice');
    act(() => lastListener().next(snapshot({ role: 'admin' }, false)));
    const aliceListener = lastListener();
    act(() => mocks.authCallback?.(null));

    expect(aliceListener.unsubscribe).toHaveBeenCalledTimes(1);
    expect(latest.user).toBeNull();
    expect(screen.getByTestId('status').textContent).toBe('idle:none');
  });
});
