import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VehicleDetail from './VehicleDetail';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
    useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
    useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useCurrency', () => ({
    useCurrency: vi.fn(),
}));

describe('VehicleDetail Page', () => {
    const mockNavigate = vi.fn();
    const mockDeleteVehicle = vi.fn();
    const mockDeleteRecord = vi.fn();
    const mockVehicleId = 'v1';
    const mockVehicle = { id: mockVehicleId, nickname: 'Civic', model: 'Honda', year: 2020 };
    const mockReminderTypes = [
        { id: 'oil-change', name: 'Oil Change', icon: '🛢️' },
        { id: 'tire-rotation', name: 'Tire Rotation', icon: '🛞' }
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        (useVehicles as any).mockReturnValue({ 
            vehicles: [mockVehicle], 
            deleteVehicle: mockDeleteVehicle,
            loading: false 
        });
        (useMaintenanceRecords as any).mockReturnValue({ 
            maintenanceRecords: [], 
            deleteMaintenanceRecord: mockDeleteRecord,
            loading: false 
        });
        (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
        (useCurrency as any).mockReturnValue({ currency: 'USD' });
    });

    test('renders correctly', () => {
        render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        expect(screen.getByText('Civic')).toBeInTheDocument();
        expect(screen.getByText('Honda')).toBeInTheDocument();
        expect(screen.getByText('2020')).toBeInTheDocument();
    });

    test('shows "Vehicle not found" if vehicle is missing', () => {
        (useVehicles as any).mockReturnValue({ vehicles: [], loading: false });
        render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        expect(screen.getByText('Vehicle not found')).toBeInTheDocument();
    });

    test('switches tabs', () => {
        render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        const tireTab = screen.getByText('Tire Rotation');
        fireEvent.click(tireTab);
        
        expect(screen.getByText('Tire Rotation History')).toBeInTheDocument();
    });

    test('opens delete vehicle modal and handles deletion', async () => {
        render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        fireEvent.click(screen.getByTitle('Delete Vehicle'));
        expect(screen.getByText('Delete Vehicle?')).toBeInTheDocument();
        
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        
        await waitFor(() => expect(mockDeleteVehicle).toHaveBeenCalledWith(mockVehicleId));
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });

    test('handles record deletion', async () => {
        const mockRecord = { id: 'r1', vehicleId: mockVehicleId, reminderTypeId: 'oil-change', date: new Date(), odometer: 1000 };
        (useMaintenanceRecords as any).mockReturnValue({ 
            maintenanceRecords: [mockRecord], 
            deleteMaintenanceRecord: mockDeleteRecord,
            loading: false 
        });

        render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} initialReminderTypeId="oil-change" />);
        
        fireEvent.click(screen.getByTitle('Delete Record'));
        
        expect(screen.getByText('Delete Record?')).toBeInTheDocument();
        
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        
        await waitFor(() => expect(mockDeleteRecord).toHaveBeenCalledWith('r1'));
    });

    test('navigates to edit vehicle', () => {
        render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByTitle('Edit Vehicle'));
        expect(mockNavigate).toHaveBeenCalledWith('edit-vehicle', mockVehicleId);
    });

    test('navigates to vehicle settings', () => {
        render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByTitle('Vehicle Settings'));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-settings', mockVehicleId);
    });
});
