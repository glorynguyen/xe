import { render, screen, fireEvent } from '@testing-library/react';
import DataExport from './DataExport';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useAuth } from '../contexts/AuthContext';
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

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

describe('DataExport Page', () => {
    const mockNavigate = vi.fn();
    const mockVehicles = [
        { id: 'v1', nickname: 'Civic', model: 'Honda', year: 2020, createdAt: new Date() }
    ];
    const mockRecords = [
        { id: 'r1', vehicleId: 'v1', reminderTypeId: 'oil-change', date: new Date(), odometer: 10000 }
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, addVehicle: vi.fn() });
        (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: mockRecords, addMaintenanceRecord: vi.fn() });
        (useReminderTypes as any).mockReturnValue({ reminderTypes: [] });
        (useAuth as any).mockReturnValue({ user: { email: 'test@example.com' } });
        
        // Mock URL.createObjectURL and URL.revokeObjectURL
        globalThis.URL.createObjectURL = vi.fn();
        globalThis.URL.revokeObjectURL = vi.fn();
    });

    test('renders correctly', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        expect(screen.getByRole('heading', { name: 'Data Management' })).toBeInTheDocument();
        expect(screen.getByText(/Summary/)).toBeInTheDocument();
        expect(screen.getByText('Civic')).toBeInTheDocument();
    });

    test('toggles vehicle selection', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        const checkbox = screen.getByRole('checkbox', { name: /Civic/ });
        
        // Initially selected
        expect(checkbox).toBeChecked();
        
        fireEvent.click(checkbox);
        expect(checkbox).not.toBeChecked();
    });

    test('handles export button click', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        const exportBtn = screen.getByText('Export CSV');
        fireEvent.click(exportBtn);
        
        // Should trigger download (which we can't easily test the actual download, but we check if it doesn't crash)
        expect(globalThis.URL.createObjectURL).toHaveBeenCalled();
    });

    test('navigates back to dashboard', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('← Back'));
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });
});
