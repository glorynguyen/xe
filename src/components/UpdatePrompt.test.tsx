import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { RegisterSWOptions } from 'vite-plugin-pwa/types';
import UpdatePrompt, { UPDATE_CHECK_INTERVAL_MS } from './UpdatePrompt';
import { LAST_SEEN_VERSION_KEY } from '../utils/appVersion';

const mocks = vi.hoisted(() => ({
  needRefresh: false,
  setNeedRefresh: vi.fn(),
  updateServiceWorker: vi.fn(),
  options: undefined as RegisterSWOptions | undefined,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: (options: RegisterSWOptions) => {
    mocks.options = options;
    return {
      needRefresh: [mocks.needRefresh, mocks.setNeedRefresh],
      offlineReady: [false, vi.fn()],
      updateServiceWorker: mocks.updateServiceWorker,
    };
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: mocks.toastSuccess, error: mocks.toastError },
}));

const mockFetchVersion = (version: string) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ version, commit: 'abc1234', buildTime: '2026-02-01T00:00:00Z' }),
  } as Response);

describe('UpdatePrompt', () => {
  beforeEach(() => {
    mocks.needRefresh = false;
    mocks.options = undefined;
    mocks.setNeedRefresh.mockReset();
    mocks.updateServiceWorker.mockReset().mockResolvedValue(undefined);
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('renders nothing when no update is waiting', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByTestId('update-prompt')).not.toBeInTheDocument();
  });

  it('shows the deployed version when an update is waiting', async () => {
    mocks.needRefresh = true;
    const fetchSpy = mockFetchVersion('2.0.0');
    render(<UpdatePrompt />);

    expect(screen.getByText('A new version is available')).toBeInTheDocument();
    expect(await screen.findByText('New version v2.0.0 available')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('/version.json'), {
      cache: 'no-store',
    });
  });

  it('keeps the generic message when the version manifest is unavailable', async () => {
    mocks.needRefresh = true;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    render(<UpdatePrompt />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(screen.getByText('A new version is available')).toBeInTheDocument();
  });

  it('activates the waiting service worker on Update', async () => {
    mocks.needRefresh = true;
    mockFetchVersion('2.0.0');
    render(<UpdatePrompt />);

    fireEvent.click(screen.getByTestId('update-prompt-reload'));
    expect(mocks.updateServiceWorker).toHaveBeenCalledWith(true);
    expect(await screen.findByText('Updating…')).toBeInTheDocument();
  });

  it('reports a failed update and re-enables the button', async () => {
    mocks.needRefresh = true;
    mockFetchVersion('2.0.0');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.updateServiceWorker.mockRejectedValue(new Error('boom'));
    render(<UpdatePrompt />);

    fireEvent.click(screen.getByTestId('update-prompt-reload'));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(screen.getByTestId('update-prompt-reload')).not.toBeDisabled();
  });

  it('dismisses the prompt on Later', () => {
    mocks.needRefresh = true;
    mockFetchVersion('2.0.0');
    render(<UpdatePrompt />);

    fireEvent.click(screen.getByTestId('update-prompt-dismiss'));
    expect(mocks.setNeedRefresh).toHaveBeenCalledWith(false);
  });

  it('announces a completed update once', () => {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, '0.9.0');
    render(<UpdatePrompt />);
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Updated to v0.0.0-test');
  });

  it('does not announce on first run', () => {
    render(<UpdatePrompt />);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('periodically checks for updates and on focus/online', () => {
    vi.useFakeTimers();
    const update = vi.fn().mockResolvedValue(undefined);
    const registration = { installing: null, update } as unknown as ServiceWorkerRegistration;
    const { unmount } = render(<UpdatePrompt />);

    act(() => mocks.options?.onRegisteredSW?.('/sw.js', registration));

    act(() => vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS));
    expect(update).toHaveBeenCalledTimes(1);

    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(update).toHaveBeenCalledTimes(2);

    act(() => window.dispatchEvent(new Event('online')));
    expect(update).toHaveBeenCalledTimes(3);

    unmount();
    act(() => vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS));
    expect(update).toHaveBeenCalledTimes(3);
  });

  it('skips checks while a worker is installing', () => {
    vi.useFakeTimers();
    const update = vi.fn().mockResolvedValue(undefined);
    const registration = { installing: {}, update } as unknown as ServiceWorkerRegistration;
    render(<UpdatePrompt />);

    act(() => mocks.options?.onRegisteredSW?.('/sw.js', registration));
    act(() => vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS));
    expect(update).not.toHaveBeenCalled();
  });

  it('logs registration errors', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<UpdatePrompt />);
    mocks.options?.onRegisterError?.(new Error('nope'));
    expect(errorSpy).toHaveBeenCalled();
  });
});
