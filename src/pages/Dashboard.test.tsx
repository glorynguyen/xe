import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Dashboard from './Dashboard';
import { useAuth } from '../contexts/AuthContext';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import * as maintenanceService from '../services/maintenance';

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

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

vi.mock('../components/FeedbackModal', () => ({
    default: ({ onClose }: { onClose: () => void }) => <div data-testid="feedback-modal"><button onClick={onClose}>Close</button></div>
}));

// We'll mock the maintenance service to control the output of calculations
vi.mock('../services/maintenance', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../services/maintenance')>();
    return {
        ...actual,
        calculateNextMaintenance: vi.fn(),
        isMaintenanceDue: vi.fn(),
        getDaysUntilDue: vi.fn(),
        calculateAverageWeeklyKm: vi.fn(),
        estimateCurrentOdometer: vi.fn(),
        formatOdometerReading: vi.fn(),
    };
});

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
        (useReminderTypes as any).mockReturnValue({ 
            reminderTypes: [{ id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false }], 
            loading: false 
        });
        
        // Default maintenance service mocks
        (maintenanceService.calculateAverageWeeklyKm as any).mockReturnValue(100);
        (maintenanceService.isMaintenanceDue as any).mockReturnValue(false);
        (maintenanceService.getDaysUntilDue as any).mockReturnValue(10);
        (maintenanceService.estimateCurrentOdometer as any).mockReturnValue(12000);
        (maintenanceService.formatOdometerReading as any).mockImplementation((val: number) => `${val.toLocaleString()} km`);
        (maintenanceService.calculateNextMaintenance as any).mockReturnValue({
            reminderTypeId: 'oil-change',
            reminderTypeName: 'Oil Change',
            nextChangeDate: new Date()
        });
    });

    test('renders correctly for guests', () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText(/Local Mode/)).toBeInTheDocument();
        expect(screen.getByText(/Want to sync across devices/)).toBeInTheDocument();
    });

    test('renders correctly for logged-in user', () => {
        (useAuth as any).mockReturnValue({ 
            user: { displayName: 'John Doe', photoURL: 'https://example.com/photo.jpg' }, 
            signInWithGoogle: mockSignIn, 
            signOut: mockSignOut 
        });
        render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText('John Doe')).toBeInTheDocument();
        expect(screen.getByAltText('John Doe')).toHaveAttribute('src', 'https://example.com/photo.jpg');
        expect(screen.queryByText(/Sign In for Cloud Sync/)).not.toBeInTheDocument();
    });

    test('handles sign out success', async () => {
        (useAuth as any).mockReturnValue({ 
            user: { displayName: 'John Doe' }, 
            signInWithGoogle: mockSignIn, 
            signOut: mockSignOut 
        });
        render(<Dashboard onNavigate={mockNavigate} />);
        
        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Sign Out'));
        
        expect(mockSignOut).toHaveBeenCalled();
    });

    test('handles sign out failure', async () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        mockSignOut.mockRejectedValue(new Error('Sign out failed'));
        (useAuth as any).mockReturnValue({ 
            user: { displayName: 'John Doe' }, 
            signInWithGoogle: mockSignIn, 
            signOut: mockSignOut 
        });
        render(<Dashboard onNavigate={mockNavigate} />);
        
        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Sign Out'));
        
        await waitFor(() => {
            expect(consoleSpy).toHaveBeenCalledWith('Error signing out:', expect.any(Error));
        });
        consoleSpy.mockRestore();
    });

    test('handles sign in header button', async () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('Sign In for Cloud Sync'));
        expect(mockSignIn).toHaveBeenCalled();
    });

    test('handles sign in banner button', async () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('Sign In Free'));
        expect(mockSignIn).toHaveBeenCalled();
    });

    test('handles sign in failure', async () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
        mockSignIn.mockRejectedValue(new Error('Sign in failed'));
        
        render(<Dashboard onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText(/Sign In Free/));
        
        await waitFor(() => {
            expect(consoleSpy).toHaveBeenCalledWith('Error signing in:', expect.any(Error));
            expect(alertSpy).toHaveBeenCalledWith('Failed to sign in. Please try again.');
        });
        consoleSpy.mockRestore();
        alertSpy.mockRestore();
    });

    test('renders loading state', () => {
        (useVehicles as any).mockReturnValue({ vehicles: [], loading: true });
        const { container } = render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText('Loading vehicles...')).toBeInTheDocument();
        expect(container.querySelector('.spinner')).toBeInTheDocument();
    });

    test('renders empty state when no vehicles', () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText(/No vehicles yet/)).toBeInTheDocument();
        fireEvent.click(screen.getAllByTestId('add-vehicle-btn')[1]);
        expect(mockNavigate).toHaveBeenCalledWith('add-vehicle');
    });

    test('sorts reminder types correctly', () => {
        (useReminderTypes as any).mockReturnValue({ 
            reminderTypes: [
                { id: 'custom-1', name: 'Z Custom', isCustom: true },
                { id: 'system-1', name: 'B System', isCustom: false },
                { id: 'oil-change', name: 'Oil Change', isCustom: false },
                { id: 'system-2', name: 'A System', isCustom: false },
            ], 
            loading: false 
        });
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        const { container } = render(<Dashboard onNavigate={mockNavigate} />);
        
        const names = Array.from(container.querySelectorAll('.reminder-name')).map(el => el.textContent);
        expect(names).toEqual(['Oil Change', 'A System', 'B System', 'Z Custom']);
    });

    test('handles vehicle search by nickname, model, and year', () => {
        const mockVehicles = [
            { id: 'v1', nickname: 'Civic', model: 'Honda', year: 2020 },
            { id: 'v2', nickname: 'Accord', model: 'Honda', year: 2022 },
            { id: 'v3', nickname: 'Beater', model: 'Ford', year: 1999 },
            { id: 'v4', nickname: 'NoInfo' }
        ];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        
        const searchInput = screen.getByPlaceholderText(/Search by name/);
        
        // Search by nickname
        fireEvent.change(searchInput, { target: { value: 'Civic' } });
        expect(screen.getByText('Civic')).toBeInTheDocument();
        expect(screen.queryByText('Accord')).not.toBeInTheDocument();

        // Search by model
        fireEvent.change(searchInput, { target: { value: 'Ford' } });
        expect(screen.getByText('Beater')).toBeInTheDocument();
        expect(screen.queryByText('Civic')).not.toBeInTheDocument();

        // Search by year
        fireEvent.change(searchInput, { target: { value: '2022' } });
        expect(screen.getByText('Accord')).toBeInTheDocument();
        expect(screen.queryByText('Civic')).not.toBeInTheDocument();

        // Clear search button
        fireEvent.click(screen.getByText('✕'));
        expect(screen.getByText('Civic')).toBeInTheDocument();
    });

    test('filtered results empty state and clear button', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        const searchInput = screen.getByPlaceholderText(/Search by name/);
        fireEvent.change(searchInput, { target: { value: 'Nonexistent' } });

        expect(screen.getByText('No results found')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Clear filters'));
        
        expect(screen.getByText('Civic')).toBeInTheDocument();
        expect(searchInput).toHaveValue('');
    });

    test('sorts maintenance records by date in vehicleRemindersMap', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        const mockRecords = [
            { vehicleId: 'v1', reminderTypeId: 'oil-change', date: '2023-01-01' },
            { vehicleId: 'v1', reminderTypeId: 'oil-change', date: '2023-02-01' }
        ];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });
        (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: mockRecords, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        
        // This triggers the sort on line 80
        expect(maintenanceService.calculateNextMaintenance).toHaveBeenCalledWith(
            expect.objectContaining({ date: '2023-02-01' }), // Should pick the latest record
            expect.anything(),
            expect.anything()
        );
    });

    test('navigates to add vehicle from top button', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });
        render(<Dashboard onNavigate={mockNavigate} />);
        
        // Find the button in dashboard-actions
        const addBtn = screen.getByTestId('add-vehicle-btn');
        fireEvent.click(addBtn);
        expect(mockNavigate).toHaveBeenCalledWith('add-vehicle');
    });

    test('navigates to vehicle detail and settings', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        
        // Detail
        fireEvent.click(screen.getByText('Civic'));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', 'v1');

        // Settings
        fireEvent.click(screen.getByTitle('Settings'));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-settings', 'v1');
    });

    test('renders overdue and due soon statuses', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });
        (useMaintenanceRecords as any).mockReturnValue({ 
            maintenanceRecords: [{ vehicleId: 'v1', reminderTypeId: 'oil-change', date: '2023-01-01' }], 
            loading: false 
        });

        // Overdue
        (maintenanceService.calculateNextMaintenance as any).mockReturnValue({
            reminderTypeId: 'oil-change',
            reminderTypeName: 'Oil Change',
            nextChangeDate: new Date('2023-01-01')
        });
        (maintenanceService.isMaintenanceDue as any).mockReturnValue(true);
        (maintenanceService.getDaysUntilDue as any).mockReturnValue(-5);

        const { rerender, container } = render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText('Overdue by 5 days')).toBeInTheDocument();
        expect(container.querySelector('.vehicle-card.due')).toBeInTheDocument();

        // Due soon
        (maintenanceService.getDaysUntilDue as any).mockReturnValue(2);
        rerender(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText('Due soon')).toBeInTheDocument();
    });

    test('renders predicted date and normal next date', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });
        (useMaintenanceRecords as any).mockReturnValue({ 
            maintenanceRecords: [{ vehicleId: 'v1', reminderTypeId: 'oil-change', date: '2023-01-01' }], 
            loading: false 
        });

        (maintenanceService.calculateNextMaintenance as any).mockReturnValue({
            reminderTypeId: 'oil-change',
            reminderTypeName: 'Oil Change',
            nextChangeDate: new Date('2024-01-01'),
            estimatedNextMaintenanceDate: new Date('2024-02-01')
        });
        (maintenanceService.isMaintenanceDue as any).mockReturnValue(false);

        render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText(/Next:/)).toBeInTheDocument();
        expect(screen.getByText(/Predicted:/)).toBeInTheDocument();
    });

    test('uses existing averageWeeklyKm if available', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic', averageWeeklyKm: 500 }];
        const mockRecords = [{ vehicleId: 'v1', reminderTypeId: 'oil-change', date: '2023-01-01' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });
        (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: mockRecords, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        
        expect(maintenanceService.calculateNextMaintenance).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ averageWeeklyKm: 500 }),
            expect.anything()
        );
    });

    test('quick log button navigates correctly', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        const logBtn = screen.getByTitle('Log Oil Change');
        fireEvent.click(logBtn);
        
        expect(mockNavigate).toHaveBeenCalledWith('add-maintenance-record', 'v1', undefined, 'oil-change');
    });

    test('renders reminder with no history', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });
        (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: [], loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        expect(screen.getByText('No history')).toBeInTheDocument();
    });

    test('vehicle settings button stops propagation', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        
        const settingsBtn = screen.getByTitle('Settings');
        fireEvent.click(settingsBtn);
        
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-settings', 'v1');
        expect(mockNavigate).not.toHaveBeenCalledWith('vehicle-detail', 'v1');
    });

    test('search clear button functionality', () => {
        const mockVehicles = [{ id: 'v1', nickname: 'Civic' }];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });

        render(<Dashboard onNavigate={mockNavigate} />);
        const searchInput = screen.getByPlaceholderText(/Search by name/);
        
        fireEvent.change(searchInput, { target: { value: 'test' } });
        const clearBtn = screen.getByText('✕');
        fireEvent.click(clearBtn);
        
        expect(searchInput).toHaveValue('');
        expect(screen.queryByText('✕')).not.toBeInTheDocument();
    });

    test('feedback modal interaction', () => {
        render(<Dashboard onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByTestId('settings-button'));
        fireEvent.click(screen.getByText('Send Feedback'));
        expect(screen.getByTestId('feedback-modal')).toBeInTheDocument();
        
        fireEvent.click(screen.getByText('Close'));
        expect(screen.queryByTestId('feedback-modal')).not.toBeInTheDocument();
    });

    test('filters overdue/upcoming/up-to-date correctly', () => {
        const mockVehicles = [
            { id: 'v1', nickname: 'Overdue Car' },
            { id: 'v2', nickname: 'Upcoming Car' },
            { id: 'v3', nickname: 'Ok Car' }
        ];
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });
        (useMaintenanceRecords as any).mockReturnValue({
            maintenanceRecords: [
                { vehicleId: 'v1', reminderTypeId: 'oil-change', date: '2023-01-01' },
                { vehicleId: 'v2', reminderTypeId: 'oil-change', date: '2023-01-01' },
                { vehicleId: 'v3', reminderTypeId: 'oil-change', date: '2023-01-01' },
            ],
            loading: false
        });

        (maintenanceService.calculateNextMaintenance as any).mockImplementation((_record: any, vehicle: any) => {
            let nextDate;
            if (vehicle.id === 'v1') nextDate = new Date('2023-01-01');
            else if (vehicle.id === 'v2') nextDate = new Date('2025-01-01');
            else nextDate = new Date('2027-01-01');
            
            return {
                reminderTypeId: 'oil-change',
                reminderTypeName: 'Oil Change',
                nextChangeDate: nextDate
            };
        });

        (maintenanceService.isMaintenanceDue as any).mockImplementation((reminder: any) => {
            return reminder.nextChangeDate.getFullYear() < 2026;
        });

        (maintenanceService.getDaysUntilDue as any).mockImplementation((date: Date) => {
            if (date.getFullYear() === 2023) return -100;
            if (date.getFullYear() === 2025) return 100;
            return 1000;
        });

        render(<Dashboard onNavigate={mockNavigate} />);

        fireEvent.click(screen.getByRole('button', { name: 'Overdue' }));
        expect(screen.getByText('Overdue Car')).toBeInTheDocument();
        expect(screen.queryByText('Upcoming Car')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Upcoming' }));
        expect(screen.getByText('Upcoming Car')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Up-to-date' }));
        expect(screen.getByText('Ok Car')).toBeInTheDocument();
    });

    test('allows quick-updating the odometer from vehicle card', async () => {
        const mockUpdateVehicle = vi.fn().mockResolvedValue(undefined);
        const mockVehicles = [
            { id: 'v1', userId: 'u1', nickname: 'Test Civic', createdAt: new Date(), updatedAt: new Date() }
        ];
        (useVehicles as any).mockReturnValue({
            vehicles: mockVehicles,
            loading: false,
            updateVehicle: mockUpdateVehicle
        });

        render(<Dashboard onNavigate={mockNavigate} />);

        // Odometer display should show mocked 12,000 km
        expect(screen.getByText('12,000 km')).toBeInTheDocument();

        // Click edit button
        const editBtn = screen.getByLabelText('Update Odometer for Test Civic');
        fireEvent.click(editBtn);

        // Edit form should be open with input
        const input = screen.getByLabelText('New odometer reading') as HTMLInputElement;
        expect(input).toBeInTheDocument();
        expect(input.value).toBe('12000');

        // Change value
        fireEvent.change(input, { target: { value: '13500' } });

        // Submit form
        const form = input.closest('form');
        fireEvent.submit(form!);

        // Wait for updateVehicle to be called
        await waitFor(() => {
            expect(mockUpdateVehicle).toHaveBeenCalledWith('v1', {
                currentOdometer: 13500,
                currentOdometerUpdatedAt: expect.any(Date)
            });
        });

        // Toast success should be called
        const toast = (await import('react-hot-toast')).default;
        expect(toast.success).toHaveBeenCalledWith('Odometer updated!');
    });
});
