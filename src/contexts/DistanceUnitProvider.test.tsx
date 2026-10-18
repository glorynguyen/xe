import { render, screen, act, waitFor } from '@testing-library/react';
import { DistanceUnitProvider } from './DistanceUnitProvider';
import { DistanceUnitContext } from './DistanceUnitContext';
import { useContext } from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('./AuthContext', () => ({
  useAuth: vi.fn(() => ({ user: null })),
}));

vi.mock('../services/firebase', () => ({
  db: {},
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  updateDoc: vi.fn(() => Promise.resolve()),
  serverTimestamp: vi.fn(),
}));

import { useAuth } from './AuthContext';
import { updateDoc } from 'firebase/firestore';

function TestConsumer() {
  const context = useContext(DistanceUnitContext);
  return (
    <div>
      <span data-testid="unit">{context?.distanceUnit}</span>
      <button onClick={() => context?.setDistanceUnit('mi')}>Set mi</button>
      <button onClick={() => context?.setDistanceUnit('km')}>Set km</button>
    </div>
  );
}

describe('DistanceUnitProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(useAuth).mockReturnValue({ user: null } as unknown as ReturnType<typeof useAuth>);
  });

  test('provides default unit km', () => {
    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );
    expect(screen.getByTestId('unit').textContent).toBe('km');
  });

  test('reads unit from localStorage', () => {
    localStorage.setItem('xe.distanceUnit', 'mi');
    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );
    expect(screen.getByTestId('unit').textContent).toBe('mi');
  });

  test('ignores invalid localStorage value', () => {
    localStorage.setItem('xe.distanceUnit', 'furlongs');
    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );
    expect(screen.getByTestId('unit').textContent).toBe('km');
  });

  test('updates unit and saves to localStorage', async () => {
    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );

    await act(async () => {
      screen.getByText('Set mi').click();
    });

    expect(screen.getByTestId('unit').textContent).toBe('mi');
    expect(localStorage.getItem('xe.distanceUnit')).toBe('mi');
  });

  test('syncs unit from user profile on login', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'user1' },
      profile: { distanceUnit: 'mi' },
      profileStatus: 'ready',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );

    expect(screen.getByTestId('unit').textContent).toBe('mi');
    await waitFor(() => {
      expect(localStorage.getItem('xe.distanceUnit')).toBe('mi');
    });
  });

  test('persists unit to Firestore when user is logged in', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'user1' },
      profile: { distanceUnit: 'km' },
      profileStatus: 'ready',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );

    await act(async () => {
      screen.getByText('Set mi').click();
    });

    expect(updateDoc).toHaveBeenCalled();
  });

  test('rolls back unit on Firestore failure', async () => {
    vi.mocked(updateDoc).mockRejectedValueOnce(new Error('Network error'));
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'user1' },
      profile: { distanceUnit: 'km' },
      profileStatus: 'ready',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );

    await act(async () => {
      screen.getByText('Set mi').click();
    });

    expect(screen.getByTestId('unit').textContent).toBe('km');
    expect(localStorage.getItem('xe.distanceUnit')).toBe('km');
  });

  test('does not call Firestore when user is not logged in', async () => {
    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );

    await act(async () => {
      screen.getByText('Set mi').click();
    });

    expect(updateDoc).not.toHaveBeenCalled();
  });

  test('does not roll back to stale unit on concurrent toggles', async () => {
    let rejectFirst!: (err: Error) => void;
    vi.mocked(updateDoc)
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockResolvedValueOnce(undefined as never);

    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'user1' },
      profile: { distanceUnit: 'km' },
      profileStatus: 'ready',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <DistanceUnitProvider>
        <TestConsumer />
      </DistanceUnitProvider>,
    );

    // First toggle: km → mi (will fail)
    await act(async () => {
      screen.getByText('Set mi').click();
    });
    // Second toggle: mi → km (succeeds)
    await act(async () => {
      screen.getByText('Set km').click();
    });

    // Now reject the first call — should NOT roll back to 'km' captured state
    await act(async () => {
      rejectFirst(new Error('slow failure'));
    });

    expect(screen.getByTestId('unit').textContent).toBe('km');
    expect(localStorage.getItem('xe.distanceUnit')).toBe('km');
  });
});
