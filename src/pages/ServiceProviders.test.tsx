import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import ServiceProviders from './ServiceProviders';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { SERVICE_PROVIDER_DRAFT_STORAGE_KEY } from '../utils/serviceProviders';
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

vi.mock('../hooks/useCurrency', () => ({
  useCurrency: vi.fn(),
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('ServiceProviders Page', () => {
  const mockNavigate = vi.fn();

  const vehicles: Vehicle[] = [
    { id: 'v1', userId: 'u1', nickname: 'Civic', createdAt: new Date(), updatedAt: new Date() },
    { id: 'v2', userId: 'u1', nickname: 'RAV4', createdAt: new Date(), updatedAt: new Date() },
  ];

  const reminderTypes: ReminderType[] = [
    { id: 'oil-change', name: 'Oil Change', icon: 'Oil', isCustom: false },
    { id: 'brake-pads', name: 'Brake Pads', icon: 'Brake', isCustom: false },
  ];

  const records: MaintenanceRecord[] = [
    createRecord({
      id: 'recent-honda',
      vehicleId: 'v1',
      reminderTypeId: 'oil-change',
      date: new Date('2026-03-15'),
      odometer: 15000,
      cost: 80,
      serviceProviderName: 'Honda Service Center',
      serviceProviderPhone: '555-0101',
      serviceProviderAddress: '123 Main St',
      notes: 'Synthetic oil',
    }),
    createRecord({
      id: 'older-honda',
      vehicleId: 'v2',
      reminderTypeId: 'brake-pads',
      date: new Date('2026-02-10'),
      odometer: 22000,
      cost: 140,
      serviceProviderName: 'honda service center',
      notes: 'Front brake pads',
    }),
    createRecord({
      id: 'quick-lube',
      vehicleId: 'v1',
      reminderTypeId: 'oil-change',
      date: new Date('2026-01-10'),
      odometer: 12000,
      cost: 40,
      serviceProviderName: 'Quick Lube',
    }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    vi.mocked(useCurrency).mockReturnValue({ currency: 'USD', setCurrency: vi.fn() });
    vi.mocked(useVehicles).mockReturnValue({
      vehicles,
      loading: false,
      addVehicle: vi.fn(),
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    } as ReturnType<typeof useVehicles>);
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: records,
      loading: false,
      addMaintenanceRecord: vi.fn(),
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    } as ReturnType<typeof useMaintenanceRecords>);
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes,
      loading: false,
      createCustomType: vi.fn(),
      updateReminderType: vi.fn(),
      deleteReminderType: vi.fn(),
    } as ReturnType<typeof useReminderTypes>);
  });

  test('renders provider summaries and selected provider details', () => {
    render(<ServiceProviders onNavigate={mockNavigate} />);

    expect(screen.getByRole('heading', { name: 'Service Providers' })).toBeInTheDocument();
    expect(screen.getByText('Providers')).toBeInTheDocument();
    expect(screen.getByText('Visits')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Honda Service Center, 2 visits/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('$220.00')).toBeInTheDocument();
    expect(screen.getByText('555-0101')).toBeInTheDocument();
    expect(screen.getByText('123 Main St')).toBeInTheDocument();
    expect(screen.getByText('Synthetic oil')).toBeInTheDocument();
  });

  test('filters providers by search query', () => {
    render(<ServiceProviders onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText('Search service providers'), {
      target: { value: 'quick' },
    });

    expect(screen.getByRole('button', { name: /Quick Lube, 1 visit/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Honda Service Center, 2 visits/i }),
    ).not.toBeInTheDocument();
  });

  test('sorts providers by total spend', () => {
    render(<ServiceProviders onNavigate={mockNavigate} />);

    const sortSelect = screen.getByLabelText('Sort service providers');
    expect(sortSelect).toHaveAttribute('id', 'providers-sort');
    expect(sortSelect.parentElement).toHaveClass('ui-form-field', 'providers-sort-field');
    expect(sortSelect).toHaveValue('recent');

    fireEvent.change(sortSelect, { target: { value: 'spend' } });
    expect(sortSelect).toHaveValue('spend');

    const providerRows = screen.getAllByRole('button', { name: /visits/i });
    expect(providerRows[0]).toHaveAccessibleName(/Honda Service Center, 2 visits/i);
  });

  test('navigates to record and vehicle details', () => {
    render(<ServiceProviders onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: /Civic, 1 visit/i }));
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', 'v1');

    fireEvent.click(
      screen.getByRole('button', { name: /View Mar 15, 2026 Maintenance record, Synthetic oil/i }),
    );
    expect(mockNavigate).toHaveBeenCalledWith('view-maintenance-record', 'v1', 'recent-honda');
  });

  test('starts a new service record with the selected provider details', () => {
    render(<ServiceProviders onNavigate={mockNavigate} />);

    expect(screen.getByRole('button', { name: 'Log Provider' })).toHaveClass('ui-button', 'ui-button--primary', 'btn-primary');
    fireEvent.click(screen.getByRole('button', { name: 'Log Provider' }));

    expect(mockNavigate).toHaveBeenCalledWith('add-maintenance-record', 'v1');
    expect(
      JSON.parse(window.sessionStorage.getItem(SERVICE_PROVIDER_DRAFT_STORAGE_KEY) ?? '{}'),
    ).toEqual({
      name: 'Honda Service Center',
      phone: '555-0101',
      address: '123 Main St',
    });
  });

  test('renders empty state when no providers exist', () => {
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [],
      loading: false,
      addMaintenanceRecord: vi.fn(),
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    } as ReturnType<typeof useMaintenanceRecords>);

    render(<ServiceProviders onNavigate={mockNavigate} />);

    expect(screen.getByText('No providers yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log Provider' }));
    expect(mockNavigate).toHaveBeenCalledWith('add-maintenance-record', 'v1');
  });
});

function createRecord(overrides: Partial<MaintenanceRecord>): MaintenanceRecord {
  return {
    id: 'record',
    userId: 'u1',
    vehicleId: 'v1',
    reminderTypeId: 'oil-change',
    date: new Date('2026-01-01'),
    odometer: 10000,
    createdAt: new Date('2026-01-01'),
    ...overrides,
  };
}
