import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import VehicleConflictCenter from './VehicleConflictCenter';
import { useAuth } from '../contexts/AuthContext';

const { mockOperations, mockVehicles, mockControls } = vi.hoisted(() => ({
  mockOperations: [] as Array<Record<string, unknown>>,
  mockVehicles: [] as Array<Record<string, unknown>>,
  mockControls: { generation: 7, failOutboxRead: false, holdInitialEmission: false, lastCallbacks: null as null | { next: (items: unknown) => void; error: (error: unknown) => void } },
}));

vi.mock('../contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('dexie', () => ({
  liveQuery: (query: () => Promise<unknown>) => ({
    subscribe: (callbacks: { next: (items: unknown) => void; error: (error: unknown) => void }) => {
      mockControls.lastCallbacks = callbacks;
      if (!mockControls.holdInitialEmission) Promise.resolve().then(query).then(callbacks.next).catch(callbacks.error);
      return { unsubscribe: vi.fn() };
    },
  }),
}));
vi.mock('../services/authSession', () => ({ getAuthSessionGeneration: () => mockControls.generation }));
vi.mock('../services/localDb', () => ({
  syncOutboxTable: {
    where: vi.fn((index: string) => ({
      equals: vi.fn((key: unknown[]) => ({
        toArray: async () => {
          if (mockControls.failOutboxRead) throw new Error('IndexedDB unavailable');
          return mockOperations.filter((row) =>
            index === '[userId+status]' && row.userId === key[0] && row.status === key[1],
          );
        },
      })),
    })),
  },
  vehiclesTable: {
    where: vi.fn((index: string) => ({
      equals: vi.fn((userId: string) => ({
        toArray: async () => mockVehicles.filter((row) => index === 'userId' && row.userId === userId),
      })),
    })),
  },
}));

const operation = (overrides: Record<string, unknown> = {}) => ({
  operationId: 'op-1',
  userId: 'account-a',
  entityType: 'vehicle',
  operationType: 'update',
  localId: '12',
  remoteId: 'remote-12',
  status: 'blocked',
  createdAt: new Date('2026-12-31T08:00:00Z'),
  baseRevision: 2,
  attemptCount: 3,
  blockedReason: 'Remote revision conflict',
  ...overrides,
});

describe('VehicleConflictCenter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOperations.splice(0);
    mockVehicles.splice(0);
    mockControls.generation = 7;
    mockControls.failOutboxRead = false;
    mockControls.holdInitialEmission = false;
    mockControls.lastCallbacks = null;
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'account-a' },
    } as unknown as ReturnType<typeof useAuth>);
  });

  test('lists only the current account blocked Vehicle updates with their local identity', async () => {
    mockOperations.push(
      operation(),
      operation({ operationId: 'other-account', userId: 'account-b' }),
      operation({ operationId: 'maintenance', entityType: 'maintenanceRecord' }),
      operation({ operationId: 'create', operationType: 'create' }),
    );
    mockVehicles.push({
      id: 12,
      userId: 'account-a',
      nickname: 'Family car',
      model: 'Honda Civic',
    });

    render(<VehicleConflictCenter />);

    expect(await screen.findByRole('heading', { name: 'Family car' })).toBeInTheDocument();
    expect(screen.getByText('Honda Civic')).toBeInTheDocument();
    expect(screen.getByText('Remote revision conflict')).toBeInTheDocument();
    expect(screen.getByText('Base revision')).toBeInTheDocument();
    expect(screen.queryByText('other-account')).not.toBeInTheDocument();
    expect(screen.queryByText('maintenance')).not.toBeInTheDocument();
    expect(screen.queryByText('create')).not.toBeInTheDocument();
    expect(screen.getByText('1 conflict need attention')).toBeInTheDocument();
  });

  test('shows an explicit empty state when the account has no blocked Vehicle updates', async () => {
    render(<VehicleConflictCenter />);
    expect(await screen.findByTestId('vehicle-conflicts-empty')).toBeInTheDocument();
  });

  test('sorts conflicts newest first and handles missing local Vehicle records', async () => {
    mockOperations.push(
      operation({ operationId: 'older', createdAt: new Date('2026-12-30T08:00:00Z') }),
      operation({ operationId: 'newer-missing-vehicle', localId: '404', createdAt: new Date('2026-12-31T10:00:00Z'), baseRevision: undefined }),
    );
    render(<VehicleConflictCenter />);
    expect(await screen.findByText('2 conflicts need attention')).toBeInTheDocument();
    const cards = screen.getAllByRole('article');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('Vehicle unavailable');
    expect(cards[0]).toHaveTextContent('Unknown');
    expect(cards[1]).toHaveTextContent('Base revision');
    expect(cards[1]).toHaveTextContent('2');
  });

  test('shows a recoverable error state when the local outbox cannot be read', async () => {
    mockControls.failOutboxRead = true;
    render(<VehicleConflictCenter />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load conflicts');
  });

  test('clears account data and shows empty state when no user is authenticated', async () => {
    vi.mocked(useAuth).mockReturnValue({ user: null } as unknown as ReturnType<typeof useAuth>);
    render(<VehicleConflictCenter />);
    expect(await screen.findByTestId('vehicle-conflicts-empty')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('ignores a late subscription result after the auth session changes', async () => {
    mockOperations.push(operation());
    mockControls.holdInitialEmission = true;
    render(<VehicleConflictCenter />);
    await waitFor(() => expect(mockControls.lastCallbacks).not.toBeNull());
    mockControls.generation = 8;
    act(() => mockControls.lastCallbacks?.next([{ operation: operation(), vehicle: undefined }]));
    expect(screen.queryByText('1 conflict need attention')).not.toBeInTheDocument();
  });

  test('renders a bounded plain-text fallback for missing or unsafe block reasons', async () => {
    mockOperations.push(operation({ blockedReason: `unsafe\u0000reason\u001f\u007f${'x'.repeat(220)}` }));
    render(<VehicleConflictCenter />);
    await waitFor(() => expect(screen.getByText((text) => text.startsWith('unsafe reason'))).toBeInTheDocument());
    expect(screen.getByText((text) => text.startsWith('unsafe reason')).textContent?.length).toBeLessThanOrEqual(180);
  });
});
