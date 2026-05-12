import { render, screen } from '@testing-library/react';
import DashboardStats from './DashboardStats';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { Vehicle, MaintenanceRecord, ReminderType } from '../types';

vi.mock('../hooks/useCurrency', () => ({
    useCurrency: vi.fn(),
}));

describe('DashboardStats', () => {
    const mockVehicles: Vehicle[] = [
        { id: 'v1', nickname: 'Car 1', userId: 'u1', createdAt: new Date(), updatedAt: new Date() }
    ];
    const mockRecords: MaintenanceRecord[] = [
        { id: 'r1', vehicleId: 'v1', userId: 'u1', reminderTypeId: 'oil-change', odometer: 1000, date: new Date(), cost: 50, createdAt: new Date() }
    ];
    const mockReminderTypes: ReminderType[] = [
        { id: 'oil-change', name: 'Oil Change', isCustom: false }
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        (useCurrency as any).mockReturnValue({ currency: 'USD' });
    });

    test('renders loading state', () => {
        render(
            <DashboardStats 
                vehicles={[]} 
                maintenanceRecords={[]} 
                reminderTypes={[]} 
                loading={true} 
            />
        );
        // eslint-disable-next-line testing-library/no-node-access
        expect(document.querySelector('.dashboard-stats.loading')).toBeInTheDocument();
    });

    test('renders stats correctly', () => {
        render(
            <DashboardStats 
                vehicles={mockVehicles} 
                maintenanceRecords={mockRecords} 
                reminderTypes={mockReminderTypes} 
            />
        );

        expect(screen.getByTestId('stat-vehicles')).toHaveTextContent('1');
        expect(screen.getByTestId('stat-records')).toHaveTextContent('1');
        expect(screen.getByTestId('stat-spend')).toHaveTextContent('$50.00');
    });

    test('calculates overdue and upcoming correctly', () => {
        const pastDate = new Date();
        pastDate.setDate(pastDate.getDate() - 200); // Overdue (180 days default)

        const overdueRecords: MaintenanceRecord[] = [
            { ...mockRecords[0], date: pastDate }
        ];

        render(
            <DashboardStats 
                vehicles={mockVehicles} 
                maintenanceRecords={overdueRecords} 
                reminderTypes={mockReminderTypes} 
            />
        );

        expect(screen.getByTestId('stat-overdue')).toHaveTextContent('1');
        expect(screen.getByTestId('stat-upcoming')).toHaveTextContent('0');
    });
});
