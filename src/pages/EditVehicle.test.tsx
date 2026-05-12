import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EditVehicle from './EditVehicle';
import { useVehicles } from '../hooks/useVehicles';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

describe('EditVehicle Page', () => {
    const mockNavigate = vi.fn();
    const mockUpdateVehicle = vi.fn();
    const mockVehicleId = 'v1';
    const mockVehicle = { id: mockVehicleId, nickname: 'Civic', model: 'Honda', year: 2020 };

    beforeEach(() => {
        vi.clearAllMocks();
        (useVehicles as any).mockReturnValue({ 
            vehicles: [mockVehicle], 
            updateVehicle: mockUpdateVehicle 
        });
    });

    test('renders correctly and populates data', () => {
        render(<EditVehicle vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        expect(screen.getByRole('heading', { name: 'Edit Vehicle' })).toBeInTheDocument();
        expect(screen.getByLabelText(/Nickname/)).toHaveValue('Civic');
        expect(screen.getByLabelText(/Model/)).toHaveValue('Honda');
        expect(screen.getByLabelText(/Year/)).toHaveValue(2020);
    });

    test('handles form submission successfully', async () => {
        mockUpdateVehicle.mockResolvedValueOnce({});

        render(<EditVehicle vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Nickname/), { target: { value: 'Civic Updated' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Changes' }));

        await waitFor(() => expect(mockUpdateVehicle).toHaveBeenCalledWith(mockVehicleId, {
            nickname: 'Civic Updated',
            model: 'Honda',
            year: 2020
        }));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
    });

    test('shows error when nickname is cleared', async () => {
        render(<EditVehicle vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Nickname/), { target: { value: '' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Changes' }));

        expect(screen.getByText('Please enter a nickname for your vehicle')).toBeInTheDocument();
        expect(mockUpdateVehicle).not.toHaveBeenCalled();
    });

    test('navigates back on cancel', () => {
        render(<EditVehicle vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('Cancel'));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
    });
});
