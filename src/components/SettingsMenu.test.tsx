import { render, screen, fireEvent } from '@testing-library/react';
import SettingsMenu from './SettingsMenu';
import { useTheme } from '../hooks/useTheme';
import { useCurrency } from '../hooks/useCurrency';
import { useAuth } from '../contexts/AuthContext';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useTheme', () => ({
    useTheme: vi.fn(),
}));

vi.mock('../hooks/useCurrency', () => ({
    useCurrency: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

describe('SettingsMenu', () => {
    const mockOnNavigate = vi.fn();
    const mockOnFeedback = vi.fn();
    const mockOnSignOut = vi.fn();
    const mockSetTheme = vi.fn();
    const mockSetCurrency = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        (useTheme as any).mockReturnValue({ theme: 'light', setTheme: mockSetTheme });
        (useCurrency as any).mockReturnValue({ currency: 'USD', setCurrency: mockSetCurrency });
        (useAuth as any).mockReturnValue({ user: { role: 'user' } });
    });

    test('toggles menu open/close', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        const button = screen.getByTestId('settings-button');
        fireEvent.click(button);
        
        expect(screen.getByText('Light Mode')).toBeInTheDocument();
        
        fireEvent.click(button);
        // eslint-disable-next-line testing-library/no-node-access
        expect(document.querySelector('.settings-menu')).not.toHaveClass('is-open');
    });

    test('cycles theme', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Light Mode'));
        
        expect(mockSetTheme).toHaveBeenCalledWith('dark');
    });

    test('cycles currency', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText(/Currency:/));
        
        expect(mockSetCurrency).toHaveBeenCalled();
    });

    test('calls onNavigate when Dashboard is clicked', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-dashboard-btn'));
        
        expect(mockOnNavigate).toHaveBeenCalledWith('admin-dashboard');
    });

    test('shows Admin Dashboard only for admin users', () => {
        // First test as admin
        (useAuth as any).mockReturnValue({ user: { role: 'admin' } });
        const { unmount } = render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );
        fireEvent.click(screen.getByTestId('settings-button'));
        expect(screen.getByText('Admin Dashboard')).toBeInTheDocument();
        unmount();

        // Then test as non-admin
        (useAuth as any).mockReturnValue({ user: { role: 'user' } });
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );
        fireEvent.click(screen.getByTestId('settings-button'));
        expect(screen.queryByText('Admin Dashboard')).not.toBeInTheDocument();
    });

    test('calls onNavigate when menu items are clicked', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-notifications-btn'));
        
        expect(mockOnNavigate).toHaveBeenCalledWith('notification-settings');
    });

    test('calls onSignOut', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Sign Out'));
        
        expect(mockOnSignOut).toHaveBeenCalled();
    });

    test('closes when backdrop is clicked', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        // eslint-disable-next-line testing-library/no-node-access
        fireEvent.click(document.querySelector('.settings-backdrop')!);
        
        // eslint-disable-next-line testing-library/no-node-access
        expect(document.querySelector('.settings-menu')).not.toHaveClass('is-open');
    });
});
