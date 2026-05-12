import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AddOilChange from './AddOilChange';
import { useOilChanges } from '../hooks/useOilChanges';
import { useVehicles } from '../hooks/useVehicles';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useOilChanges', () => ({
    useOilChanges: vi.fn(),
}));

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

describe('AddOilChange Page', () => {
    const mockNavigate = vi.fn();
    const mockAddOilChange = vi.fn();
    const mockVehicleId = 'v1';

    beforeEach(() => {
        vi.clearAllMocks();
        (useOilChanges as any).mockReturnValue({ addOilChange: mockAddOilChange });
        (useVehicles as any).mockReturnValue({ 
            vehicles: [{ id: mockVehicleId, nickname: 'Civic' }] 
        });
    });

    test('renders correctly', () => {
        render(<AddOilChange vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        expect(screen.getByRole('heading', { name: 'Add Oil Change' })).toBeInTheDocument();
        expect(screen.getByText('for Civic')).toBeInTheDocument();
    });

    test('handles form submission successfully', async () => {
        mockAddOilChange.mockResolvedValueOnce({});

        render(<AddOilChange vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
        fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: 'Test note' } });
        
        fireEvent.submit(screen.getByRole('button', { name: 'Add Oil Change' }));

        await waitFor(() => expect(mockAddOilChange).toHaveBeenCalledWith(expect.objectContaining({
            vehicleId: mockVehicleId,
            odometer: 15000,
            notes: 'Test note'
        })));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
    });

    test('shows error message on validation failure', async () => {
        render(<AddOilChange vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        // Invalid odometer (must be positive)
        fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '-1' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Add Oil Change' }));

        expect(screen.getByText(/Please enter a valid odometer reading/)).toBeInTheDocument();
        expect(mockAddOilChange).not.toHaveBeenCalled();
    });

    test('handles addOilChange error', async () => {
        mockAddOilChange.mockRejectedValueOnce(new Error('Failed'));

        render(<AddOilChange vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Add Oil Change' }));

        await waitFor(() => expect(screen.getByText('Failed to add oil change record. Please try again.')).toBeInTheDocument());
    });

    test('renders "Vehicle not found" if vehicle is missing', () => {
        (useVehicles as any).mockReturnValue({ vehicles: [] });
        render(<AddOilChange vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        expect(screen.getByText('Vehicle not found')).toBeInTheDocument();
    });

    test('navigates back to vehicle detail on cancel', () => {
        render(<AddOilChange vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('Cancel'));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
    });
});
