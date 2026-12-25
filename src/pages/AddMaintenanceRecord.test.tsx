import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AddMaintenanceRecord from './AddMaintenanceRecord';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { SERVICE_PROVIDER_DRAFT_STORAGE_KEY } from '../utils/serviceProviders';
import { describe, test, expect, vi, beforeEach } from 'vitest';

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

vi.mock('../components/ReceiptPhotoUploader', () => ({
  default: () => <div data-testid="photo-uploader" />,
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('AddMaintenanceRecord Page', () => {
  const mockNavigate = vi.fn();
  const mockAddRecord = vi.fn();
  const mockVehicleId = 'v1';
  const mockReminderTypes = [
    { id: 'oil-change', name: 'Oil Change', icon: '🛢️' },
    { id: 'tire-rotation', name: 'Tire Rotation', icon: '🛞' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    (useMaintenanceRecords as any).mockReturnValue({
      addMaintenanceRecord: mockAddRecord,
      maintenanceRecords: [],
    });
    (useVehicles as any).mockReturnValue({
      vehicles: [{ id: mockVehicleId, nickname: 'Civic' }],
    });
    (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
    (useCurrency as any).mockReturnValue({ currency: 'USD' });
  });

  test('renders the missing-vehicle fallback with a shared back button', () => {
    (useVehicles as any).mockReturnValue({ vehicles: [] });

    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    const backButton = screen.getByRole('button', { name: 'Back' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--ghost');
    fireEvent.click(backButton);
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });

  test('renders correctly', () => {
    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    expect(screen.getByText('Add Maintenance Record')).toBeInTheDocument();
    expect(screen.getByText('for Civic')).toBeInTheDocument();
  });

  test('handles form submission successfully', async () => {
    mockAddRecord.mockResolvedValueOnce({});

    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
    fireEvent.change(screen.getByLabelText(/Service Cost/), { target: { value: '50.00' } });
    fireEvent.change(screen.getByLabelText(/Workshop or Provider/), {
      target: { value: 'Honda Service Center' },
    });
    fireEvent.change(screen.getByLabelText(/Provider Phone/), {
      target: { value: '+84 90 123 4567' },
    });
    fireEvent.change(screen.getByLabelText(/Provider Address/), {
      target: { value: '123 Nguyen Trai' },
    });
    fireEvent.change(screen.getByLabelText(/Warranty Until Date/), {
      target: { value: '2027-05-01' },
    });
    fireEvent.change(screen.getByLabelText(/Warranty Until Odometer/), {
      target: { value: '25000' },
    });

    fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() =>
      expect(mockAddRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          vehicleId: mockVehicleId,
          odometer: 15000,
          cost: 50,
          serviceProviderName: 'Honda Service Center',
          serviceProviderPhone: '+84 90 123 4567',
          serviceProviderAddress: '123 Nguyen Trai',
          warrantyUntilDate: new Date('2027-05-01'),
          warrantyUntilOdometer: 25000,
        }),
      ),
    );
    expect(mockNavigate).toHaveBeenCalledWith(
      'vehicle-detail',
      mockVehicleId,
      undefined,
      'oil-change',
    );
  });

  test('returns to the originating page after saving and on back', async () => {
    mockAddRecord.mockResolvedValueOnce({});

    render(
      <AddMaintenanceRecord
        vehicleId={mockVehicleId}
        reminderTypeId="oil-change"
        fromPage="add-maintenance-record"
        returnTo="today"
        onNavigate={mockNavigate}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(mockNavigate).toHaveBeenCalledWith('today');
    mockNavigate.mockClear();

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('today'));
  });

  test('offers the estimated current odometer as a one-tap fill', () => {
    (useVehicles as any).mockReturnValue({
      vehicles: [{ id: mockVehicleId, nickname: 'Civic', currentOdometer: 42310 }],
    });

    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: /Use estimate: 42,310 km/ }));
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(42310);
    expect(screen.queryByRole('button', { name: /Use estimate/ })).not.toBeInTheDocument();
  });

  test('quick-fills reusable details from the latest matching service', () => {
    (useMaintenanceRecords as any).mockReturnValue({
      addMaintenanceRecord: mockAddRecord,
      maintenanceRecords: [
        {
          id: 'older',
          vehicleId: mockVehicleId,
          reminderTypeId: 'oil-change',
          date: new Date('2024-01-01'),
          odometer: 10000,
          cost: 45,
          serviceProviderName: 'Old Shop',
          serviceProviderPhone: '111',
          serviceProviderAddress: 'Old Street',
          createdAt: new Date('2024-01-01'),
        },
        {
          id: 'latest',
          vehicleId: mockVehicleId,
          reminderTypeId: 'oil-change',
          date: new Date('2024-06-01'),
          odometer: 15000,
          cost: 55.5,
          serviceProviderName: 'Honda Service Center',
          serviceProviderPhone: '+84 90 123 4567',
          serviceProviderAddress: '123 Nguyen Trai',
          createdAt: new Date('2024-06-01'),
        },
        {
          id: 'other-type',
          vehicleId: mockVehicleId,
          reminderTypeId: 'tire-rotation',
          date: new Date('2024-12-01'),
          odometer: 17000,
          cost: 30,
          serviceProviderName: 'Tire Shop',
          createdAt: new Date('2024-12-01'),
        },
      ],
    });

    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    const quickFillButton = screen.getByRole('button', { name: 'Use previous details' });
    expect(quickFillButton).toHaveClass(
      'ui-button',
      'ui-button--secondary',
      'btn-secondary',
      'quick-fill-btn',
    );
    fireEvent.click(quickFillButton);

    expect(screen.getByLabelText(/Service Cost/)).toHaveValue(55.5);
    expect(screen.getByLabelText(/Workshop or Provider/)).toHaveValue('Honda Service Center');
    expect(screen.getByLabelText(/Provider Phone/)).toHaveValue('+84 90 123 4567');
    expect(screen.getByLabelText(/Provider Address/)).toHaveValue('123 Nguyen Trai');
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(null);
  });

  test('fills service provider details from known providers', () => {
    const allRecords = [
      {
        id: 'provider-1',
        vehicleId: 'v2',
        reminderTypeId: 'oil-change',
        date: new Date('2024-08-01'),
        odometer: 22000,
        serviceProviderName: 'Honda Service Center',
        serviceProviderPhone: '+84 90 123 4567',
        serviceProviderAddress: '123 Nguyen Trai',
        createdAt: new Date('2024-08-01'),
      },
      {
        id: 'provider-2',
        vehicleId: 'v3',
        reminderTypeId: 'tire-rotation',
        date: new Date('2024-07-01'),
        odometer: 18000,
        serviceProviderName: 'Tire Shop',
        serviceProviderPhone: '222',
        serviceProviderAddress: '456 Le Loi',
        createdAt: new Date('2024-07-01'),
      },
    ];

    (useMaintenanceRecords as any).mockImplementation((requestedVehicleId?: string) => ({
      addMaintenanceRecord: mockAddRecord,
      maintenanceRecords: requestedVehicleId ? [] : allRecords,
    }));

    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText('Known Providers'), {
      target: { value: 'honda service center' },
    });

    expect(screen.getByLabelText(/Workshop or Provider/)).toHaveValue('Honda Service Center');
    expect(screen.getByLabelText(/Provider Phone/)).toHaveValue('+84 90 123 4567');
    expect(screen.getByLabelText(/Provider Address/)).toHaveValue('123 Nguyen Trai');
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(null);
  });

  test('prefills service provider details from provider page draft and consumes it once', () => {
    window.sessionStorage.setItem(
      SERVICE_PROVIDER_DRAFT_STORAGE_KEY,
      JSON.stringify({
        name: 'Honda Service Center',
        phone: '+84 90 123 4567',
        address: '123 Nguyen Trai',
      }),
    );

    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    expect(screen.getByLabelText(/Workshop or Provider/)).toHaveValue('Honda Service Center');
    expect(screen.getByLabelText(/Provider Phone/)).toHaveValue('+84 90 123 4567');
    expect(screen.getByLabelText(/Provider Address/)).toHaveValue('123 Nguyen Trai');
    expect(window.sessionStorage.getItem(SERVICE_PROVIDER_DRAFT_STORAGE_KEY)).toBeNull();
  });

  test('prevents decreasing odometer', async () => {
    (useMaintenanceRecords as any).mockReturnValue({
      addMaintenanceRecord: mockAddRecord,
      maintenanceRecords: [{ odometer: 20000 }],
    });

    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

    expect(
      screen.getByText(/Odometer reading cannot be lower than previous record/),
    ).toBeInTheDocument();
    expect(mockAddRecord).not.toHaveBeenCalled();
  });

  test('handles validation error from helper', async () => {
    render(<AddMaintenanceRecord vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '-1' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

    expect(screen.getByText(/Please enter a valid odometer reading/)).toBeInTheDocument();
  });

  test('navigates to dashboard if fromPage is set', async () => {
    mockAddRecord.mockResolvedValueOnce({});

    render(
      <AddMaintenanceRecord
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        fromPage="add-maintenance-record"
      />,
    );

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '15000' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('dashboard'));
  });
});
