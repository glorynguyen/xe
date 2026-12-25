import { render, screen, fireEvent } from '@testing-library/react';
import CostAnalytics from './CostAnalytics';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { Vehicle, MaintenanceRecord, ReminderType, FuelRecord } from '../types';

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
  useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
  useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useFuelRecords', () => ({
  useFuelRecords: vi.fn(),
}));

vi.mock('../hooks/useCurrency', () => ({
  useCurrency: vi.fn(),
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('CostAnalytics Page', () => {
  const mockNavigate = vi.fn();

  const mockVehicles: Vehicle[] = [
    {
      id: 'v1',
      userId: 'u1',
      nickname: 'Honda Civic',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'v2',
      userId: 'u1',
      nickname: 'Toyota RAV4',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const mockRecords: MaintenanceRecord[] = [
    {
      id: 'r1',
      vehicleId: 'v1',
      userId: 'u1',
      reminderTypeId: 'oil-change',
      date: new Date('2024-05-01'),
      odometer: 10000,
      cost: 50,
      createdAt: new Date(),
    },
    {
      id: 'r2',
      vehicleId: 'v1',
      userId: 'u1',
      reminderTypeId: 'tire-rotation',
      date: new Date('2024-05-15'),
      odometer: 12000,
      cost: 100,
      createdAt: new Date(),
    },
    {
      id: 'r3',
      vehicleId: 'v2',
      userId: 'u1',
      reminderTypeId: 'oil-change',
      date: new Date('2024-05-05'),
      odometer: 20000,
      cost: 60,
      createdAt: new Date(),
    },
  ];

  const mockFuelRecords: FuelRecord[] = [
    {
      id: 'f1',
      vehicleId: 'v1',
      userId: 'u1',
      date: new Date('2024-05-20'),
      odometer: 12400,
      liters: 30,
      totalCost: 45,
      fullTank: true,
      createdAt: new Date(),
    },
    {
      id: 'f2',
      vehicleId: 'v2',
      userId: 'u1',
      date: new Date('2024-05-21'),
      odometer: 20400,
      liters: 35,
      totalCost: 55,
      fullTank: true,
      createdAt: new Date(),
    },
  ];

  const mockReminderTypes: ReminderType[] = [
    { id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false },
    { id: 'tire-rotation', name: 'Tire Rotation', icon: '🔄', isCustom: false },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useCurrency).mockReturnValue({ currency: 'USD', setCurrency: vi.fn() });
    vi.mocked(useVehicles).mockReturnValue({ vehicles: mockVehicles, loading: false } as any);
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: mockRecords,
      loading: false,
    } as any);
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: mockReminderTypes,
      loading: false,
    } as any);
    vi.mocked(useFuelRecords).mockReturnValue({
      fuelRecords: mockFuelRecords,
      loading: false,
    } as any);
  });

  test('renders loading state', () => {
    vi.mocked(useVehicles).mockReturnValue({ vehicles: [], loading: true } as any);
    render(<CostAnalytics onNavigate={mockNavigate} />);
    expect(screen.getByText('Analyzing spends...')).toBeInTheDocument();
  });

  test('renders empty state when no records exist', () => {
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [],
      loading: false,
    } as any);
    vi.mocked(useFuelRecords).mockReturnValue({ fuelRecords: [], loading: false } as any);
    render(<CostAnalytics onNavigate={mockNavigate} />);
    expect(screen.getByText('No expenses recorded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log Maintenance Cost' })).toHaveClass(
      'ui-button',
      'ui-button--primary',
      'btn-primary',
    );
  });

  test('renders stats and charts correctly for all vehicles', () => {
    render(<CostAnalytics onNavigate={mockNavigate} />);

    // Header
    expect(screen.getByText('Cost Analytics')).toBeInTheDocument();

    // Total Spend ($50 + $100 + $60 maintenance, $45 + $55 fuel = $310)
    expect(screen.getByText('$310.00')).toBeInTheDocument();

    // Categories list
    expect(screen.getAllByText('Oil Change')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Tire Rotation')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Fuel')[0]).toBeInTheDocument();

    // Donut breakdown list values
    expect(screen.getAllByText('$110.00')[0]).toBeInTheDocument(); // Oil Change sum
    expect(screen.getAllByText('$100.00')[0]).toBeInTheDocument(); // Tire Rotation sum
    expect(screen.getAllByText('$100.00')[1]).toBeInTheDocument(); // Fuel sum
  });

  test('filters stats and charts by selected vehicle', () => {
    render(<CostAnalytics onNavigate={mockNavigate} />);

    // Change selector to v1 (Honda Civic)
    const selector = screen.getByLabelText('Select Vehicle');
    expect(selector).toHaveAttribute('id', 'cost-analytics-vehicle-filter');
    expect(selector.parentElement).toHaveClass('ui-form-field', 'vehicle-selector-wrapper');
    expect(selector).toHaveClass('vehicle-dropdown');
    fireEvent.change(selector, { target: { value: 'v1' } });

    // Total Spend for v1 only ($50 + $100 maintenance + $45 fuel = $195)
    expect(screen.getByText('$195.00')).toBeInTheDocument();

    // Total Spend for all vehicles should NOT be displayed as the summary
    expect(screen.queryByText('$310.00')).not.toBeInTheDocument();
  });

  test('shows fuel-only spending when there are no maintenance costs', () => {
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [],
      loading: false,
    } as any);

    render(<CostAnalytics onNavigate={mockNavigate} />);

    expect(screen.getAllByText('$100.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Fuel')[0]).toBeInTheDocument();
    expect(screen.getByText('2 expense entries total')).toBeInTheDocument();
  });

  test('navigates back to dashboard when clicking back button', () => {
    render(<CostAnalytics onNavigate={mockNavigate} />);
    const backBtn = screen.getByLabelText('Back to dashboard');
    expect(backBtn).toHaveClass('ui-button', 'ui-button--ghost', 'back-btn');
    fireEvent.click(backBtn);
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });
});
