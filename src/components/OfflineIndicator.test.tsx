import { render, screen, act } from '@testing-library/react';
import OfflineIndicator from './OfflineIndicator';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

describe('OfflineIndicator', () => {
    let originalNavigatorOnLine: boolean;

    beforeEach(() => {
        vi.useFakeTimers();
        originalNavigatorOnLine = navigator.onLine;
    });

    afterEach(() => {
        vi.useRealTimers();
        Object.defineProperty(navigator, 'onLine', { value: originalNavigatorOnLine, configurable: true });
    });

    test('renders nothing when online', () => {
        Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
        const { container } = render(<OfflineIndicator />);
        expect(container.firstChild).toBeNull();
    });

    test('renders offline banner when offline', () => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
        render(<OfflineIndicator />);
        expect(screen.getByText('You are offline. Changes will sync when reconnected.')).toBeInTheDocument();
    });

    test('shows offline icon when offline', () => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
        render(<OfflineIndicator />);
        expect(screen.getByText('⚡')).toBeInTheDocument();
    });

    test('shows "Back online!" when going back online', () => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
        render(<OfflineIndicator />);

        // Simulate going online
        Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
        act(() => {
            window.dispatchEvent(new Event('online'));
        });

        expect(screen.getByText('Back online!')).toBeInTheDocument();
        expect(screen.getByText('✓')).toBeInTheDocument();
    });

    test('hides banner 3 seconds after going back online', () => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
        const { container } = render(<OfflineIndicator />);

        // Simulate going online
        act(() => {
            window.dispatchEvent(new Event('online'));
        });

        expect(screen.getByText('Back online!')).toBeInTheDocument();

        // Fast-forward 3 seconds
        act(() => {
            vi.advanceTimersByTime(3000);
        });

        expect(container.firstChild).toBeNull();
    });

    test('shows offline banner when going offline', () => {
        Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
        const { container } = render(<OfflineIndicator />);
        expect(container.firstChild).toBeNull();

        // Simulate going offline
        act(() => {
            window.dispatchEvent(new Event('offline'));
        });

        expect(screen.getByText('You are offline. Changes will sync when reconnected.')).toBeInTheDocument();
    });

    test('applies correct CSS class when offline', () => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
        render(<OfflineIndicator />);
        const indicator = screen.getByText('You are offline. Changes will sync when reconnected.').closest('.offline-indicator');
        expect(indicator).toHaveClass('offline');
    });

    test('applies correct CSS class when back online', () => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
        render(<OfflineIndicator />);

        act(() => {
            window.dispatchEvent(new Event('online'));
        });

        const indicator = screen.getByText('Back online!').closest('.offline-indicator');
        expect(indicator).toHaveClass('online');
    });

    test('cleans up event listeners on unmount', () => {
        Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
        const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');

        const { unmount } = render(<OfflineIndicator />);
        unmount();

        expect(removeEventListenerSpy).toHaveBeenCalledWith('online', expect.any(Function));
        expect(removeEventListenerSpy).toHaveBeenCalledWith('offline', expect.any(Function));
        removeEventListenerSpy.mockRestore();
    });
});
