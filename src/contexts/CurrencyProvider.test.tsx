import { render, screen, act } from '@testing-library/react';
import { CurrencyProvider } from './CurrencyProvider';
import { CurrencyContext } from './CurrencyContext';
import { useContext } from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

// Mock AuthContext
vi.mock('./AuthContext', () => ({
  useAuth: vi.fn(() => ({ user: null })),
}));

// Mock Firebase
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
  const context = useContext(CurrencyContext);
  return (
    <div>
      <span data-testid="currency">{context?.currency}</span>
      <button onClick={() => context?.setCurrency('EUR')}>Set EUR</button>
      <button onClick={() => context?.setCurrency('GBP')}>Set GBP</button>
    </div>
  );
}

describe('CurrencyProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(useAuth).mockReturnValue({ user: null } as unknown as ReturnType<typeof useAuth>);
  });

  test('provides default currency USD', () => {
    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );
    expect(screen.getByTestId('currency').textContent).toBe('USD');
  });

  test('reads currency from localStorage', () => {
    localStorage.setItem('currency', 'CAD');
    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );
    expect(screen.getByTestId('currency').textContent).toBe('CAD');
  });

  test('updates currency and saves to localStorage', async () => {
    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );

    await act(async () => {
      screen.getByText('Set EUR').click();
    });

    expect(screen.getByTestId('currency').textContent).toBe('EUR');
    expect(localStorage.getItem('currency')).toBe('EUR');
  });

  test('syncs currency from user profile on login', () => {
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'user1' },
      profile: { currency: 'JPY' },
      profileStatus: 'ready',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );

    expect(screen.getByTestId('currency').textContent).toBe('JPY');
    expect(localStorage.getItem('currency')).toBe('JPY');
  });

  test('does not sync currency until the profile is ready', () => {
    localStorage.setItem('currency', 'CAD');
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'user1' },
      profile: { currency: 'JPY' },
      profileStatus: 'loading',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );

    expect(screen.getByTestId('currency').textContent).toBe('CAD');
    expect(localStorage.getItem('currency')).toBe('CAD');
    expect(updateDoc).not.toHaveBeenCalled();
  });

  test('persists currency to Firestore when user is logged in', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'user1' },
      profile: { currency: 'USD' },
      profileStatus: 'ready',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );

    await act(async () => {
      screen.getByText('Set EUR').click();
    });

    expect(updateDoc).toHaveBeenCalled();
  });

  test('rolls back currency on Firestore failure', async () => {
    vi.mocked(updateDoc).mockRejectedValueOnce(new Error('Network error'));
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'user1' },
      profile: { currency: 'USD' },
      profileStatus: 'ready',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );

    await act(async () => {
      screen.getByText('Set EUR').click();
    });

    // Should rollback to USD
    expect(screen.getByTestId('currency').textContent).toBe('USD');
    expect(localStorage.getItem('currency')).toBe('USD');
  });

  test('does not call Firestore when user is not logged in', async () => {
    vi.mocked(useAuth).mockReturnValue({ user: null } as unknown as ReturnType<typeof useAuth>);

    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );

    await act(async () => {
      screen.getByText('Set GBP').click();
    });

    expect(updateDoc).not.toHaveBeenCalled();
    expect(screen.getByTestId('currency').textContent).toBe('GBP');
  });

  test('does not roll back to stale currency on concurrent toggles', async () => {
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
      profile: { currency: 'USD' },
      profileStatus: 'ready',
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <CurrencyProvider>
        <TestConsumer />
      </CurrencyProvider>,
    );

    // First toggle: USD → EUR (will fail)
    await act(async () => {
      screen.getByText('Set EUR').click();
    });
    // Second toggle: EUR → GBP (succeeds)
    await act(async () => {
      screen.getByText('Set GBP').click();
    });

    // Now reject the first call — should NOT roll back to 'USD'
    await act(async () => {
      rejectFirst(new Error('slow failure'));
    });

    expect(screen.getByTestId('currency').textContent).toBe('GBP');
    expect(localStorage.getItem('currency')).toBe('GBP');
  });
});
