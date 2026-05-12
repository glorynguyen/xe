import { render, screen, fireEvent } from '@testing-library/react';
import InstallPrompt from './InstallPrompt';
import { isAppInstalled } from '../services/firebase';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/firebase', () => ({
    isAppInstalled: vi.fn(),
}));

describe('InstallPrompt Component', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        (isAppInstalled as any).mockReturnValue(false);
    });

    test('renders when not installed and not dismissed', () => {
        render(<InstallPrompt />);
        expect(screen.getByText('Install Oil Change Reminder')).toBeInTheDocument();
    });

    test('does not render if already installed', () => {
        (isAppInstalled as any).mockReturnValue(true);
        render(<InstallPrompt />);
        expect(screen.queryByText('Install Oil Change Reminder')).not.toBeInTheDocument();
    });

    test('does not render if dismissed', () => {
        localStorage.setItem('installPromptDismissed', 'true');
        render(<InstallPrompt />);
        expect(screen.queryByText('Install Oil Change Reminder')).not.toBeInTheDocument();
    });

    test('dismisses when close button is clicked', () => {
        render(<InstallPrompt />);
        fireEvent.click(screen.getByText('×'));
        expect(screen.queryByText('Install Oil Change Reminder')).not.toBeInTheDocument();
        expect(localStorage.getItem('installPromptDismissed')).toBe('true');
    });

    test('permanently dismisses when "Don\'t show again" is clicked', () => {
        render(<InstallPrompt />);
        fireEvent.click(screen.getByText("Don't show again"));
        expect(screen.queryByText('Install Oil Change Reminder')).not.toBeInTheDocument();
        expect(localStorage.getItem('installPromptDismissed')).toBe('permanent');
    });
});
