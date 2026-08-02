import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EditMaintenanceRecord from './EditMaintenanceRecord';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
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

describe('EditMaintenanceRecord Page', () => {
  const mockNavigate = vi.fn();
  const mockUpdateRecord = vi.fn();
  const mockVehicleId = 'v1';
  const mockRecordId = 'r1';
  const mockRecord = {
    id: mockRecordId,
    vehicleId: mockVehicleId,
    reminderTypeId: 'oil-change',
    date: new Date('2026-05-01'),
    odometer: 10000,
    cost: 50,
    serviceProviderName: 'Original Garage',
    serviceProviderPhone: '0901234567',
    serviceProviderAddress: 'Old address',
    warrantyUntilDate: new Date('2027-05-01'),
    warrantyUntilOdometer: 20000,
    notes: 'Initial note',
  };
  const mockReminderTypes = [
    { id: 'oil-change', name: 'Oil Change', icon: '🛢️' },
    { id: 'tire-rotation', name: 'Tire Rotation', icon: '🛞' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [mockRecord],
      updateMaintenanceRecord: mockUpdateRecord,
    });
    (useVehicles as any).mockReturnValue({
      vehicles: [{ id: mockVehicleId, nickname: 'Civic' }],
    });
    (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
    (useCurrency as any).mockReturnValue({ currency: 'USD' });
  });

  test('renders correctly and populates data', () => {
    render(
      <EditMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Edit Maintenance Record' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(10000);
    expect(screen.getByLabelText(/Service Cost/)).toHaveValue(50);
    expect(screen.getByLabelText(/Workshop or Provider/)).toHaveValue('Original Garage');
    expect(screen.getByLabelText(/Provider Phone/)).toHaveValue('0901234567');
    expect(screen.getByLabelText(/Provider Address/)).toHaveValue('Old address');
    expect(screen.getByLabelText(/Warranty Until Date/)).toHaveValue('2027-05-01');
    expect(screen.getByLabelText(/Warranty Until Odometer/)).toHaveValue(20000);
    expect(screen.getByLabelText(/Notes/)).toHaveValue('Initial note');
  });

  test('handles form submission successfully', async () => {
    mockUpdateRecord.mockResolvedValueOnce({});

    render(
      <EditMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '11000' } });
    fireEvent.change(screen.getByLabelText(/Workshop or Provider/), {
      target: { value: 'New Garage' },
    });
    fireEvent.change(screen.getByLabelText(/Warranty Until Odometer/), {
      target: { value: '22000' },
    });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() =>
      expect(mockUpdateRecord).toHaveBeenCalledWith(
        mockRecordId,
        expect.objectContaining({
          odometer: 11000,
          serviceProviderName: 'New Garage',
          warrantyUntilOdometer: 22000,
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

  test('navigates back on cancel', () => {
    render(
      <EditMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });
});
