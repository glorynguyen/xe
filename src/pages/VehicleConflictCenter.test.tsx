import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import VehicleConflictCenter from './VehicleConflictCenter';
import { useAuth } from '../contexts/AuthContext';

const { mockOperations, mockVehicles } = vi.hoisted(() => ({
  mockOperations: [] as Array<Record<string, unknown>>,
  mockVehicles: [] as Array<Record<string, unknown>>,
}));

vi.mock('../contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../services/authSession', () => ({ getAuthSessionGeneration: () => 7 }));
vi.mock('../services/localDb', () => ({
  syncOutboxTable: {
    where: vi.fn((index: string) => ({
      equals: vi.fn((key: unknown[]) => ({
        toArray: async () => mockOperations.filter((row) =>
          index === '[userId+status]' && row.userId === key[0] && row.status === key[1],
        ),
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

  test('renders a bounded plain-text fallback for missing or unsafe block reasons', async () => {
    mockOperations.push(operation({ blockedReason: undefined }));
    render(<VehicleConflictCenter />);
    await waitFor(() => expect(screen.getByText('The update could not be synchronized.')).toBeInTheDocument());
  });
});
