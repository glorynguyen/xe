import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AddVehicle from './AddVehicle';
import { useVehicles } from '../hooks/useVehicles';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

describe('AddVehicle Page', () => {
    const mockNavigate = vi.fn();
    const mockAddVehicle = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        (useVehicles as any).mockReturnValue({ addVehicle: mockAddVehicle });
    });

    test('renders correctly', () => {
        render(<AddVehicle onNavigate={mockNavigate} />);
        expect(screen.getByRole('heading', { name: 'Add Vehicle' })).toBeInTheDocument();
        expect(screen.getByLabelText(/Nickname/)).toBeInTheDocument();
    });

    test('handles form submission successfully', async () => {
        mockAddVehicle.mockResolvedValueOnce({ id: 'v1' });

        render(<AddVehicle onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Nickname/), { target: { value: 'My Car' } });
        fireEvent.change(screen.getByLabelText(/Model/), { target: { value: 'Civic' } });
        fireEvent.change(screen.getByLabelText(/Year/), { target: { value: '2020' } });
        
        fireEvent.submit(screen.getByRole('button', { name: 'Add Vehicle' }));

        await waitFor(() => expect(mockAddVehicle).toHaveBeenCalledWith({
            nickname: 'My Car',
            model: 'Civic',
            year: 2020
        }));
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });

    test('shows error when nickname is missing', async () => {
        render(<AddVehicle onNavigate={mockNavigate} />);
        
        fireEvent.submit(screen.getByRole('button', { name: 'Add Vehicle' }));

        expect(screen.getByText('Please enter a nickname for your vehicle')).toBeInTheDocument();
        expect(mockAddVehicle).not.toHaveBeenCalled();
    });

    test('handles addVehicle error', async () => {
        mockAddVehicle.mockRejectedValueOnce(new Error('Failed'));

        render(<AddVehicle onNavigate={mockNavigate} />);
        
        fireEvent.change(screen.getByLabelText(/Nickname/), { target: { value: 'My Car' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Add Vehicle' }));

        await waitFor(() => expect(screen.getByText('Failed to add vehicle. Please try again.')).toBeInTheDocument());
    });

    test('navigates back to dashboard on cancel', () => {
        render(<AddVehicle onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('Cancel'));
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });

    test('navigates back to dashboard on back button click', () => {
        render(<AddVehicle onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('← Back'));
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });
});
