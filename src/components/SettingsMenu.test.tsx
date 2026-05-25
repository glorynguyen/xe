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

    test('cycles theme through all states', () => {
        const { rerender } = render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        
        // Light -> Dark
        fireEvent.click(screen.getByText('Light Mode'));
        expect(mockSetTheme).toHaveBeenCalledWith('dark');

        // Dark -> System
        (useTheme as any).mockReturnValue({ theme: 'dark', setTheme: mockSetTheme });
        rerender(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );
        fireEvent.click(screen.getByText('Dark Mode'));
        expect(mockSetTheme).toHaveBeenCalledWith('system');

        // System -> Light
        (useTheme as any).mockReturnValue({ theme: 'system', setTheme: mockSetTheme });
        rerender(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );
        fireEvent.click(screen.getByText('System Theme'));
        expect(mockSetTheme).toHaveBeenCalledWith('light');
    });

    test('displays correct icons for themes', () => {
        const { rerender } = render(
            <SettingsMenu onNavigate={mockOnNavigate} onFeedback={mockOnFeedback} onSignOut={mockOnSignOut} />
        );
        fireEvent.click(screen.getByTestId('settings-button'));
        expect(screen.getByText('☀️')).toBeInTheDocument();

        (useTheme as any).mockReturnValue({ theme: 'dark', setTheme: mockSetTheme });
        rerender(<SettingsMenu onNavigate={mockOnNavigate} onFeedback={mockOnFeedback} onSignOut={mockOnSignOut} />);
        expect(screen.getByText('🌙')).toBeInTheDocument();

        (useTheme as any).mockReturnValue({ theme: 'system', setTheme: mockSetTheme });
        rerender(<SettingsMenu onNavigate={mockOnNavigate} onFeedback={mockOnFeedback} onSignOut={mockOnSignOut} />);
        expect(screen.getByText('🌓')).toBeInTheDocument();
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

    test('falls back to currency code if label not found', () => {
        (useCurrency as any).mockReturnValue({ currency: 'XYZ', setCurrency: mockSetCurrency });
        render(<SettingsMenu onNavigate={mockOnNavigate} onFeedback={mockOnFeedback} onSignOut={mockOnSignOut} />);
        fireEvent.click(screen.getByTestId('settings-button'));
        expect(screen.getByText('Currency: XYZ')).toBeInTheDocument();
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
        
        fireEvent.click(screen.getByTestId('nav-dashboard-btn'));
        expect(mockOnNavigate).toHaveBeenCalledWith('admin-dashboard');
        
        fireEvent.click(screen.getByTestId('nav-reminders-btn'));
        expect(mockOnNavigate).toHaveBeenCalledWith('manage-reminder-types');

        fireEvent.click(screen.getByTestId('nav-calendar-btn'));
        expect(mockOnNavigate).toHaveBeenCalledWith('calendar');

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-analytics-btn'));
        expect(mockOnNavigate).toHaveBeenCalledWith('cost-analytics');

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-providers-btn'));
        expect(mockOnNavigate).toHaveBeenCalledWith('service-providers');

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-parts-btn'));
        expect(mockOnNavigate).toHaveBeenCalledWith('parts-inventory');
        
        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-notifications-btn'));
        expect(mockOnNavigate).toHaveBeenCalledWith('notification-settings');

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-export-btn'));
        expect(mockOnNavigate).toHaveBeenCalledWith('data-export');
    });

    test('shows calendar in desktop navigation and closes after click', () => {
        render(
            <SettingsMenu
                onNavigate={mockOnNavigate}
                onFeedback={mockOnFeedback}
                onSignOut={mockOnSignOut}
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        expect(screen.getByText('Schedule Calendar')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('nav-calendar-btn'));

        expect(mockOnNavigate).toHaveBeenCalledWith('calendar');
        // eslint-disable-next-line testing-library/no-node-access
        expect(document.querySelector('.settings-menu')).not.toHaveClass('is-open');
    });

    test('shows Admin Dashboard and handles click for admin users', () => {
        (useAuth as any).mockReturnValue({ user: { role: 'admin' } });
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );
        fireEvent.click(screen.getByTestId('settings-button'));
        const adminBtn = screen.getByText('Admin Dashboard');
        expect(adminBtn).toBeInTheDocument();
        
        fireEvent.click(adminBtn);
        expect(mockOnNavigate).toHaveBeenCalledWith('admin-dashboard');
    });

    test('calls onFeedback', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Send Feedback'));
        
        expect(mockOnFeedback).toHaveBeenCalled();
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

    test('stays open when clicking inside the menu', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        // eslint-disable-next-line testing-library/no-node-access
        expect(document.querySelector('.settings-menu')).toHaveClass('is-open');

        // Click on a menu item (which is inside the menu)
        // Note: handleMenuClick will close it, but we want to test the click-outside effect
        // So let's just click on the dropdown container itself if possible, or a non-action part
        // eslint-disable-next-line testing-library/no-node-access
        fireEvent.mouseDown(document.querySelector('.settings-dropdown')!);
        
        // eslint-disable-next-line testing-library/no-node-access
        expect(document.querySelector('.settings-menu')).toHaveClass('is-open');
    });

    test('closes when clicking outside', () => {
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        // eslint-disable-next-line testing-library/no-node-access
        expect(document.querySelector('.settings-menu')).toHaveClass('is-open');

        fireEvent.mouseDown(document.body);
        
        // eslint-disable-next-line testing-library/no-node-access
        expect(document.querySelector('.settings-menu')).not.toHaveClass('is-open');
    });

    test('locks body scroll on mobile when open', () => {
        const originalWidth = window.innerWidth;
        // Mock mobile width
        Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 375 });
        
        const { unmount } = render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        expect(document.body.style.overflow).toBe('hidden');

        fireEvent.click(screen.getByTestId('settings-button'));
        expect(document.body.style.overflow).toBe('auto');

        // Cleanup
        unmount();
        expect(document.body.style.overflow).toBe('auto');
        Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: originalWidth });
    });

    test('does not lock body scroll on desktop when open', () => {
        const originalWidth = window.innerWidth;
        // Mock desktop width
        Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1024 });
        
        render(
            <SettingsMenu 
                onNavigate={mockOnNavigate} 
                onFeedback={mockOnFeedback} 
                onSignOut={mockOnSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        expect(document.body.style.overflow).not.toBe('hidden');

        // Cleanup
        Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: originalWidth });
    });

});
