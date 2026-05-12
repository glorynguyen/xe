import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EditOilChange from './EditOilChange';
import { useOilChanges } from '../hooks/useOilChanges';
import { useVehicles } from '../hooks/useVehicles';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useOilChanges', () => ({
    useOilChanges: vi.fn(),
}));

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

describe('EditOilChange Page', () => {
    const mockNavigate = vi.fn();
    const mockUpdateOilChange = vi.fn();
    const mockVehicleId = 'v1';
    const mockOilChangeId = 'o1';
    const mockOilChange = { 
        id: mockOilChangeId, 
        vehicleId: mockVehicleId, 
        date: new Date('2026-05-01'), 
        odometer: 10000,
        notes: 'Initial note'
    };

    beforeEach(() => {
        vi.clearAllMocks();
        (useOilChanges as any).mockReturnValue({ 
            oilChanges: [mockOilChange], 
            updateOilChange: mockUpdateOilChange 
        });
        (useVehicles as any).mockReturnValue({ 
            vehicles: [{ id: mockVehicleId, nickname: 'Civic' }] 
        });
    });

    test('renders correctly and populates data', () => {
        render(<EditOilChange vehicleId={mockVehicleId} oilChangeId={mockOilChangeId} onNavigate={mockNavigate} />);
        expect(screen.getByRole('heading', { name: 'Edit Oil Change' })).toBeInTheDocument();
        expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(10000);
        expect(screen.getByLabelText(/Notes/)).toHaveValue('Initial note');
    });

    test('handles form submission successfully', async () => {
        mockUpdateOilChange.mockResolvedValueOnce({});

        render(<EditOilChange vehicleId={mockVehicleId} oilChangeId={mockOilChangeId} onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '11000' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Changes' }));

        await waitFor(() => expect(mockUpdateOilChange).toHaveBeenCalledWith(mockOilChangeId, expect.objectContaining({
            odometer: 11000,
        })));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
    });

    test('navigates back on cancel', () => {
        render(<EditOilChange vehicleId={mockVehicleId} oilChangeId={mockOilChangeId} onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('Cancel'));
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
    });
});
