import { render, screen, fireEvent } from '@testing-library/react';
import Dashboard from './Dashboard';
import { useAuth } from '../contexts/AuthContext';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
    useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
    useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useTheme', () => ({
    useTheme: () => ({ theme: 'light', setTheme: vi.fn() })
}));

vi.mock('../hooks/useCurrency', () => ({
    useCurrency: () => ({ currency: 'USD', setCurrency: vi.fn() })
}));

vi.mock('../components/FeedbackModal', () => ({
    default: ({ onClose }: { onClose: () => void }) => <div data-testid="feedback-modal"><button onClick={onClose}>Close</button></div>
}));

describe('Dashboard Page', () => {
    const mockNavigate = vi.fn();
    const mockSignIn = vi.fn();
    const mockSignOut = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        (useAuth as any).mockReturnValue({ 
            user: null, 
            signInWithGoogle: mockSignIn, 
            signOut: mockSignOut 
        });
        (useVehicles as any).mockReturnValue({ vehicles: [], loading: false });
        (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: [], loading: false });
        (useReminderTypes as any).mockReturnValue({ reminderTypes: [{ id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false }], loading: false });
    });

    test('renders correctly for guests', () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText(/Local Mode/)).toBeInTheDocument();
        expect(screen.getByText(/Want to sync across devices/)).toBeInTheDocument();
    });

    test('renders empty state when no vehicles', () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText(/No vehicles yet/)).toBeInTheDocument();
    });

    test('renders vehicle list', () => {
        const mockVehicles = [
            { id: 'v1', nickname: 'My Civic', model: 'Civic', year: 2020, createdAt: new Date() }
        ];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText('My Civic')).toBeInTheDocument();
        expect(screen.getByText('Civic')).toBeInTheDocument();
    });

    test('handles vehicle search', () => {
        const mockVehicles = [
            { id: 'v1', nickname: 'Civic', createdAt: new Date() },
            { id: 'v2', nickname: 'Accord', createdAt: new Date() }
        ];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        
        const searchInput = screen.getByPlaceholderText(/Search by name/);
        fireEvent.change(searchInput, { target: { value: 'Civic' } });

        expect(screen.getByText('Civic')).toBeInTheDocument();
        expect(screen.queryByText('Accord')).not.toBeInTheDocument();
    });

    test('handles sign in', () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText(/Sign In for Cloud Sync/));
        expect(mockSignIn).toHaveBeenCalled();
    });

    test('opens feedback modal', () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        // Settings menu is inside Dashboard
        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Send Feedback'));
        expect(screen.getByTestId('feedback-modal')).toBeInTheDocument();
    });

    test('navigates to add vehicle', () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        fireEvent.click(screen.getAllByTestId('add-vehicle-btn')[0]);
        expect(mockNavigate).toHaveBeenCalledWith('add-vehicle');
    });

    test('navigates to vehicle detail on click', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic', createdAt: new Date() }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('Civic'));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', 'v1');
    });

    test('handles filter chips', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic', createdAt: new Date() }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByRole('button', { name: 'Overdue' }));
        // Civic has no history, so it's not overdue, it should disappear
        expect(screen.queryByText('Civic')).not.toBeInTheDocument();
        
        fireEvent.click(screen.getByRole('button', { name: 'All' }));
        expect(screen.getByText('Civic')).toBeInTheDocument();
    });
});
