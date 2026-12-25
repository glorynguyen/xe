import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import WarrantyCenter from './WarrantyCenter';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { MaintenanceRecord, ReminderType, Vehicle } from '../types';

vi.mock('../hooks/useMaintenanceRecords', () => ({
  useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
  useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('WarrantyCenter Page', () => {
  const mockNavigate = vi.fn();

  const vehicles: Vehicle[] = [
    {
      id: 'v1',
      userId: 'u1',
      nickname: 'Civic',
      currentOdometer: 15000,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'v2',
      userId: 'u1',
      nickname: 'RAV4',
      currentOdometer: 45000,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const reminderTypes: ReminderType[] = [
    { id: 'battery', name: 'Battery', icon: 'Battery', isCustom: false },
    { id: 'brake-pads', name: 'Brake Pads', icon: 'Brake', isCustom: false },
    { id: 'tire-replacement', name: 'Tire Replacement', icon: 'Tire', isCustom: false },
  ];

  const records: MaintenanceRecord[] = [
    {
      id: 'active-record',
      userId: 'u1',
      vehicleId: 'v1',
      reminderTypeId: 'battery',
      date: new Date('2026-01-01'),
      odometer: 10000,
      serviceProviderName: 'Honda Service Center',
      warrantyUntilDate: new Date('2026-12-31'),
      warrantyUntilOdometer: 30000,
      createdAt: new Date(),
    },
    {
      id: 'expiring-record',
      userId: 'u1',
      vehicleId: 'v1',
      reminderTypeId: 'brake-pads',
      date: new Date('2026-01-15'),
      odometer: 14000,
      warrantyUntilDate: new Date('2026-02-10'),
      warrantyUntilOdometer: 15800,
      createdAt: new Date(),
    },
    {
      id: 'expired-record',
      userId: 'u1',
      vehicleId: 'v2',
      reminderTypeId: 'tire-replacement',
      date: new Date('2025-01-01'),
      odometer: 30000,
      warrantyUntilDate: new Date('2025-12-31'),
      warrantyUntilOdometer: 40000,
      createdAt: new Date(),
    },
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-01T10:00:00Z'));
    vi.clearAllMocks();

    vi.mocked(useVehicles).mockReturnValue({
      vehicles,
      loading: false,
      addVehicle: vi.fn(),
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    } as ReturnType<typeof useVehicles>);
    vi.mocked(useMaintenanceRecords).mockReturnValue(createMaintenanceRecordsHookReturn(records));
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes,
      loading: false,
      createCustomType: vi.fn(),
      updateReminderType: vi.fn(),
      deleteReminderType: vi.fn(),
    } as ReturnType<typeof useReminderTypes>);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('groups warranty records by status', () => {
    render(<WarrantyCenter onNavigate={mockNavigate} />);

    expect(screen.getByRole('heading', { name: 'Warranty Center' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /dashboard/i })).toHaveClass(
      'ui-button',
      'ui-button--ghost',
    );
    fireEvent.click(screen.getByRole('button', { name: /dashboard/i }));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    expect(screen.getByRole('button', { name: /Honda Service Center/ })).toBeInTheDocument();
    expect(screen.getByText('Battery')).toBeInTheDocument();
    expect(screen.getByText('Brake Pads')).toBeInTheDocument();
    expect(screen.getByText('Tire Replacement')).toBeInTheDocument();
    const allFilter = screen.getByRole('button', { name: 'All 3' });
    expect(allFilter).toHaveClass('ui-button', 'ui-button--ghost', 'warranty-filter', 'active');
    expect(screen.getByRole('button', { name: /Expiring Soon 1/ })).toHaveClass(
      'ui-button',
      'ui-button--ghost',
      'warranty-filter',
    );
    expect(screen.getByRole('button', { name: /Active 1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Expired 1/ })).toBeInTheDocument();
  });

  test('filters to expiring warranties', () => {
    render(<WarrantyCenter onNavigate={mockNavigate} />);

    const expiringFilter = screen.getByRole('button', { name: /Expiring Soon 1/ });
    fireEvent.click(expiringFilter);

    expect(expiringFilter).toHaveClass('ui-button', 'ui-button--ghost', 'warranty-filter', 'active');
    expect(screen.getByText('Brake Pads')).toBeInTheDocument();
    expect(screen.queryByText('Battery')).not.toBeInTheDocument();
    expect(screen.queryByText('Tire Replacement')).not.toBeInTheDocument();
  });

  test('opens record detail when a warranty row is selected', () => {
    render(<WarrantyCenter onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: /Battery/ }));

    expect(mockNavigate).toHaveBeenCalledWith('view-maintenance-record', 'v1', 'active-record');
  });

  test('renders empty state when there are no warranty records', () => {
    vi.mocked(useMaintenanceRecords).mockReturnValue(createMaintenanceRecordsHookReturn([]));

    render(<WarrantyCenter onNavigate={mockNavigate} />);

    expect(screen.getByText('No warranties logged')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Warranty Record' })).toHaveClass(
      'ui-button',
      'ui-button--primary',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add Warranty Record' }));
    expect(mockNavigate).toHaveBeenCalledWith('add-maintenance-record', 'v1');
  });

  test('navigates to add vehicle from the empty state when no vehicles exist', () => {
    vi.mocked(useMaintenanceRecords).mockReturnValue(createMaintenanceRecordsHookReturn([]));
    vi.mocked(useVehicles).mockReturnValue({
      vehicles: [],
      loading: false,
      addVehicle: vi.fn(),
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    } as ReturnType<typeof useVehicles>);

    render(<WarrantyCenter onNavigate={mockNavigate} />);

    const addVehicleButton = screen.getByRole('button', { name: 'Add Vehicle' });
    expect(addVehicleButton).toHaveClass('ui-button', 'ui-button--primary');
    fireEvent.click(addVehicleButton);
    expect(mockNavigate).toHaveBeenCalledWith('add-vehicle');
  });
});

function createMaintenanceRecordsHookReturn(
  maintenanceRecords: MaintenanceRecord[],
): ReturnType<typeof useMaintenanceRecords> {
  return {
    maintenanceRecords,
    loading: false,
    addMaintenanceRecord: vi.fn(),
    updateMaintenanceRecord: vi.fn(),
    deleteMaintenanceRecord: vi.fn(),
    getLastMaintenanceRecord: vi.fn(),
  };
}
