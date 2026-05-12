import { render, screen, fireEvent } from '@testing-library/react';
import ManageReminderTypes from './ManageReminderTypes';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useReminderTypes', () => ({
    useReminderTypes: vi.fn(),
}));

describe('ManageReminderTypes Page', () => {
    const mockNavigate = vi.fn();
    const mockReminderTypes = [
        { id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false },
        { id: 'custom-1', name: 'Spark Plugs', icon: '🔌', isCustom: true }
    ];
    const mockCreateCustomType = vi.fn();
    const mockUpdateReminderType = vi.fn();
    const mockDeleteReminderType = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        (useReminderTypes as any).mockReturnValue({
            reminderTypes: mockReminderTypes,
            loading: false,
            createCustomType: mockCreateCustomType,
            updateReminderType: mockUpdateReminderType,
            deleteReminderType: mockDeleteReminderType
        });
    });

    test('renders correctly', () => {
        render(<ManageReminderTypes onNavigate={mockNavigate} />);
        expect(screen.getByRole('heading', { name: 'Maintenance Types' })).toBeInTheDocument();
        expect(screen.getByText('Oil Change')).toBeInTheDocument();
        expect(screen.getByText('Spark Plugs')).toBeInTheDocument();
    });

    test('opens add modal', () => {
        render(<ManageReminderTypes onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByTestId('add-reminder-type-btn'));
        expect(screen.getByText('Add New Maintenance Type')).toBeInTheDocument();
    });

    test('handles adding a new type', async () => {
        render(<ManageReminderTypes onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByTestId('add-reminder-type-btn'));
        
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Brakes' } });
        fireEvent.click(screen.getByText('Save Type'));
        
        expect(mockCreateCustomType).toHaveBeenCalledWith('Brakes', '🔧', {
            km: undefined,
            days: undefined
        });
    });

    test('handles deleting a custom type', () => {
        render(<ManageReminderTypes onNavigate={mockNavigate} />);
        const deleteBtns = screen.getAllByTestId('delete-btn');
        // Only custom-1 has a delete button
        fireEvent.click(deleteBtns[0]);
        
        expect(screen.getByText('Delete Type?')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Delete'));
        
        expect(mockDeleteReminderType).toHaveBeenCalledWith('custom-1');
    });

    test('navigates back to dashboard', () => {
        render(<ManageReminderTypes onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('← Back'));
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });
});
