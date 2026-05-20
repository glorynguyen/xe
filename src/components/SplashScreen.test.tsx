import { render, screen, act } from '@testing-library/react';
import SplashScreen from './SplashScreen';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

describe('SplashScreen', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    test('renders splash screen initially', () => {
        render(<SplashScreen />);
        expect(screen.getByText('OilReminder')).toBeInTheDocument();
        expect(screen.getByText('Car Maintenance Tracker')).toBeInTheDocument();
        expect(screen.getByText('🔧')).toBeInTheDocument();
    });

    test('renders splash-screen class', () => {
        const { container } = render(<SplashScreen />);
        expect(container.querySelector('.splash-screen')).toBeInTheDocument();
    });

    test('renders loader element', () => {
        const { container } = render(<SplashScreen />);
        expect(container.querySelector('.splash-loader')).toBeInTheDocument();
    });

    test('hides after 1500ms', () => {
        const { container } = render(<SplashScreen />);
        expect(container.querySelector('.splash-screen')).toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(1500);
        });

        expect(container.firstChild).toBeNull();
    });

    test('does not hide before 1500ms', () => {
        const { container } = render(<SplashScreen />);

        act(() => {
            vi.advanceTimersByTime(1000);
        });

        expect(container.querySelector('.splash-screen')).toBeInTheDocument();
    });

    test('cleans up timer on unmount', () => {
        const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
        const { unmount } = render(<SplashScreen />);
        unmount();
        expect(clearTimeoutSpy).toHaveBeenCalled();
        clearTimeoutSpy.mockRestore();
    });
});
