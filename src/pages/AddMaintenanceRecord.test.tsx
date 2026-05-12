import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AddMaintenanceRecord from './AddMaintenanceRecord';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useMaintenanceRecords', () => ({
    useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
    useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useCurrency', () => ({
    useCurrency: vi.fn(),
}));

vi.mock('../components/ReceiptPhotoUploader', () => ({
    default: () => <div data-testid="photo-uploader" />
}));

describe('AddMaintenanceRecord Page', () => {
    const mockNavigate = vi.fn();
    const mockAddRecord = vi.fn();
    const mockVehicleId = 'v1';
    const mockReminderTypes = [
        { id: 'oil-change', name: 'Oil Change', icon: '🛢️' },
        { id: 'tire-rotation', name: 'Tire Rotation', icon: '🛞' }
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        (useMaintenanceRecords as any).mockReturnValue({ 
            addMaintenanceRecord: mockAddRecord,
            maintenanceRecords: [] 
        });
        (useVehicles as any).mockReturnValue({ 
            vehicles: [{ id: mockVehicleId, nickname: 'Civic' }] 
        });
        (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
        (useCurrency as any).mockReturnValue({ currency: 'USD' });
    });

    test('renders correctly', () => {
        render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        expect(screen.getByText('Add Maintenance Record')).toBeInTheDocument();
        expect(screen.getByText('for Civic')).toBeInTheDocument();
    });

    test('handles form submission successfully', async () => {
        mockAddRecord.mockResolvedValueOnce({});

        render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
        fireEvent.change(screen.getByLabelText(/Service Cost/), { target: { value: '50.00' } });
        
        fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

        await waitFor(() => expect(mockAddRecord).toHaveBeenCalledWith(expect.objectContaining({
            vehicleId: mockVehicleId,
            odometer: 15000,
            cost: 50
        })));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId, undefined, 'oil-change');
    });

    test('prevents decreasing odometer', async () => {
        (useMaintenanceRecords as any).mockReturnValue({ 
            addMaintenanceRecord: mockAddRecord,
            maintenanceRecords: [{ odometer: 20000 }] 
        });

        render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

        expect(screen.getByText(/Odometer reading cannot be lower than previous record/)).toBeInTheDocument();
        expect(mockAddRecord).not.toHaveBeenCalled();
    });

    test('handles validation error from helper', async () => {
        render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '-1' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

        expect(screen.getByText(/Please enter a valid odometer reading/)).toBeInTheDocument();
    });

    test('navigates to dashboard if fromPage is set', async () => {
        mockAddRecord.mockResolvedValueOnce({});

        render(
            <AddMaintenanceRecord 
                vehicleId={mockVehicleId} 
                onNavigate={mockNavigate} 
                fromPage="add-maintenance-record" 
            />
        );
        
        fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('dashboard'));
    });
});
