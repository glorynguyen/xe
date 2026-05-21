import { render, screen, fireEvent } from '@testing-library/react';
import BottomNav from './BottomNav';
import { useAuth } from '../contexts/AuthContext';
import { describe, test, expect, vi, beforeEach } from 'vitest';

// Mock useAuth
vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

describe('BottomNav', () => {
    const mockNavigate = vi.fn();
    const mockFeedback = vi.fn();
    const mockSignOut = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        (useAuth as any).mockReturnValue({ user: null });
    });

    test('renders correctly', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        expect(screen.getByTestId('dashboard-btn')).toBeInTheDocument();
        expect(screen.getByTestId('add-vehicle-btn')).toBeInTheDocument();
        expect(screen.getByTestId('nav-analytics-btn')).toBeInTheDocument();
        expect(screen.getByTestId('settings-button')).toBeInTheDocument();
    });

    test('calls onNavigate when nav items are clicked', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('add-vehicle-btn'));
        expect(mockNavigate).toHaveBeenCalledWith('add-vehicle');
    });

    test('toggles more menu', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        expect(screen.queryByText('More Options')).not.toBeInTheDocument();
        
        fireEvent.click(screen.getByTestId('settings-button'));
        expect(screen.getByText('More Options')).toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Close menu'));
        expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    });

    test('calls onFeedback from more menu', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Send Feedback'));
        
        expect(mockFeedback).toHaveBeenCalled();
        expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    });

    test('shows sign out button when user is logged in', () => {
        (useAuth as any).mockReturnValue({ user: { uid: '123' } });

        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        expect(screen.getByText('Sign Out')).toBeInTheDocument();

        fireEvent.click(screen.getByText('Sign Out'));
        expect(mockSignOut).toHaveBeenCalled();
    });

    test('closes more menu when backdrop is clicked', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        expect(screen.getByText('More Options')).toBeInTheDocument();

        // The backdrop is a div with a click handler
        // eslint-disable-next-line testing-library/no-node-access
        const backdrop = document.querySelector('.more-menu-backdrop');
        if (backdrop) {
            fireEvent.click(backdrop);
        }
        expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    });

    test('navigates to admin-dashboard from more menu', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Admin Dashboard'));
        
        expect(mockNavigate).toHaveBeenCalledWith('admin-dashboard');
        expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    });

    test('navigates from more menu items', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-notifications-btn'));
        
        expect(mockNavigate).toHaveBeenCalledWith('notification-settings');
        expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    });

    test('navigates to calendar from more menu', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-calendar-btn'));
        
        expect(mockNavigate).toHaveBeenCalledWith('calendar');
        expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    });

    test('navigates to checklist from more menu', () => {
        render(
            <BottomNav 
                currentPage="dashboard" 
                onNavigate={mockNavigate} 
                onFeedback={mockFeedback} 
                onSignOut={mockSignOut} 
            />
        );

        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByTestId('nav-checklist-btn'));
        
        expect(mockNavigate).toHaveBeenCalledWith('inspection-checklist');
        expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    });
});
