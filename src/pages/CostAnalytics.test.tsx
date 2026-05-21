import { render, screen, fireEvent } from '@testing-library/react';
import CostAnalytics from './CostAnalytics';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { Vehicle, MaintenanceRecord, ReminderType } from '../types';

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

describe('CostAnalytics Page', () => {
    const mockNavigate = vi.fn();
    
    const mockVehicles: Vehicle[] = [
        { id: 'v1', userId: 'u1', nickname: 'Honda Civic', createdAt: new Date(), updatedAt: new Date() },
        { id: 'v2', userId: 'u1', nickname: 'Toyota RAV4', createdAt: new Date(), updatedAt: new Date() },
    ];

    const mockRecords: MaintenanceRecord[] = [
        { id: 'r1', vehicleId: 'v1', userId: 'u1', reminderTypeId: 'oil-change', date: new Date('2024-05-01'), odometer: 10000, cost: 50, createdAt: new Date() },
        { id: 'r2', vehicleId: 'v1', userId: 'u1', reminderTypeId: 'tire-rotation', date: new Date('2024-05-15'), odometer: 12000, cost: 100, createdAt: new Date() },
        { id: 'r3', vehicleId: 'v2', userId: 'u1', reminderTypeId: 'oil-change', date: new Date('2024-05-05'), odometer: 20000, cost: 60, createdAt: new Date() },
    ];

    const mockReminderTypes: ReminderType[] = [
        { id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false },
        { id: 'tire-rotation', name: 'Tire Rotation', icon: '🔄', isCustom: false },
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(useCurrency).mockReturnValue({ currency: 'USD', setCurrency: vi.fn() });
        vi.mocked(useVehicles).mockReturnValue({ vehicles: mockVehicles, loading: false } as any);
        vi.mocked(useMaintenanceRecords).mockReturnValue({ maintenanceRecords: mockRecords, loading: false } as any);
        vi.mocked(useReminderTypes).mockReturnValue({ reminderTypes: mockReminderTypes, loading: false } as any);
    });

    test('renders loading state', () => {
        vi.mocked(useVehicles).mockReturnValue({ vehicles: [], loading: true } as any);
        render(<CostAnalytics onNavigate={mockNavigate} />);
        expect(screen.getByText('Analyzing spends...')).toBeInTheDocument();
    });

    test('renders empty state when no records exist', () => {
        vi.mocked(useMaintenanceRecords).mockReturnValue({ maintenanceRecords: [], loading: false } as any);
        render(<CostAnalytics onNavigate={mockNavigate} />);
        expect(screen.getByText('No expenses recorded')).toBeInTheDocument();
    });

    test('renders stats and charts correctly for all vehicles', () => {
        render(<CostAnalytics onNavigate={mockNavigate} />);
        
        // Header
        expect(screen.getByText('Cost Analytics')).toBeInTheDocument();
        
        // Total Spend ($50 + $100 + $60 = $210)
        expect(screen.getByText('$210.00')).toBeInTheDocument();
        
        // Categories list
        expect(screen.getAllByText('Oil Change')[0]).toBeInTheDocument();
        expect(screen.getAllByText('Tire Rotation')[0]).toBeInTheDocument();
        
        // Donut breakdown list values
        expect(screen.getAllByText('$110.00')[0]).toBeInTheDocument(); // Oil Change sum
        expect(screen.getAllByText('$100.00')[0]).toBeInTheDocument(); // Tire Rotation sum
    });

    test('filters stats and charts by selected vehicle', () => {
        render(<CostAnalytics onNavigate={mockNavigate} />);
        
        // Change selector to v1 (Honda Civic)
        const selector = screen.getByLabelText('Select Vehicle');
        fireEvent.change(selector, { target: { value: 'v1' } });
        
        // Total Spend for v1 only ($50 + $100 = $150)
        expect(screen.getByText('$150.00')).toBeInTheDocument();
        
        // Total Spend for v2 ($60) should NOT be displayed as the summary
        expect(screen.queryByText('$210.00')).not.toBeInTheDocument();
    });

    test('navigates back to dashboard when clicking back button', () => {
        render(<CostAnalytics onNavigate={mockNavigate} />);
        const backBtn = screen.getByLabelText('Back to dashboard');
        fireEvent.click(backBtn);
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });
});
