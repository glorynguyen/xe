import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EditMaintenanceRecord from './EditMaintenanceRecord';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

const distanceState = vi.hoisted(() => ({ unit: 'km' as 'km' | 'mi' }));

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
  default: ({
    photos,
    onChange,
    onCapHit,
    disabled,
  }: {
    photos: unknown[];
    onChange: (photos: unknown[]) => void;
    onCapHit: (reason: 'vehicle-cap' | 'total-cap') => void;
    disabled?: boolean;
  }) => (
    <div data-testid="photo-uploader" data-count={photos.length} data-disabled={String(!!disabled)}>
      <button type="button" onClick={() => onChange([])}>
        Clear Photos
      </button>
      <button type="button" onClick={() => onCapHit('vehicle-cap')}>
        Hit Cap
      </button>
    </div>
  ),
}));

vi.mock('../components/ReceiptCapModal', () => ({
  default: ({ reason, onClose }: { reason: string; onClose: () => void }) => (
    <div data-testid="cap-modal" data-reason={reason}>
      <button type="button" onClick={onClose}>
        Close Cap Modal
      </button>
    </div>
  ),
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: distanceState.unit, setDistanceUnit: vi.fn() }),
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
    currency: 'EUR',
    serviceProviderName: 'Original Garage',
    serviceProviderPhone: '0901234567',
    serviceProviderAddress: 'Old address',
    warrantyUntilDate: new Date('2027-05-01'),
    warrantyUntilOdometer: 20000,
    notes: 'Initial note',
    receiptPhotos: [{ id: 'p1' }],
  };
  const mockReminderTypes = [
    { id: 'oil-change', name: 'Oil Change', icon: '🛢️' },
    { id: 'tire-rotation', name: 'Tire Rotation', icon: '🛞' },
  ];

  const mockRecords = (records: unknown[]) =>
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: records,
      updateMaintenanceRecord: mockUpdateRecord,
    });

  const renderPage = (recordId = mockRecordId) =>
    render(
      <EditMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={recordId}
        onNavigate={mockNavigate}
      />,
    );

  const submit = () => fireEvent.submit(screen.getByRole('button', { name: 'Save Changes' }));

  beforeEach(() => {
    vi.clearAllMocks();
    distanceState.unit = 'km';
    mockRecords([mockRecord]);
    (useVehicles as any).mockReturnValue({
      vehicles: [{ id: mockVehicleId, nickname: 'Civic' }],
    });
    (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
    (useCurrency as any).mockReturnValue({ currency: 'USD' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('renders correctly and populates data', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Edit Maintenance Record' })).toBeInTheDocument();
    expect(screen.getByText('for Civic')).toBeInTheDocument();
    expect(screen.getByLabelText(/Maintenance Type/)).toHaveValue('oil-change');
    expect(screen.getByLabelText(/^Date/)).toHaveValue('2026-05-01');
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(10000);
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveAttribute(
      'aria-describedby',
      'odometer-hint',
    );
    expect(screen.getByText('Enter the current odometer reading in kilometers')).toHaveAttribute(
      'id',
      'odometer-hint',
    );
    expect(screen.getByLabelText(/Service Cost/)).toHaveValue(50);
    expect(screen.getByLabelText(/Workshop or Provider/)).toHaveValue('Original Garage');
    expect(screen.getByLabelText(/Provider Phone/)).toHaveValue('0901234567');
    expect(screen.getByLabelText(/Provider Address/)).toHaveValue('Old address');
    expect(screen.getByLabelText(/Warranty Until Date/)).toHaveValue('2027-05-01');
    expect(screen.getByLabelText(/Warranty Until Odometer/)).toHaveValue(20000);
    expect(screen.getByLabelText(/Notes/)).toHaveValue('Initial note');
    expect(screen.getByText('12/500 characters')).toBeInTheDocument();
    expect(screen.getByLabelText(/Notes/)).toHaveAttribute('aria-describedby', 'notes-hint');
    expect(screen.getByText('Enter the current odometer reading in kilometers')).toBeInTheDocument();
    expect(screen.getByTestId('photo-uploader')).toHaveAttribute('data-count', '1');
    expect(screen.getByText('$')).toBeInTheDocument();
  });

  test('shows loading state and navigates back when the vehicle is missing', () => {
    (useVehicles as any).mockReturnValue({ vehicles: [] });
    renderPage();
    expect(screen.getByText('Loading data...')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });

  test('shows loading state when the record is missing', () => {
    renderPage('does-not-exist');
    expect(screen.getByText('Loading data...')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Edit Maintenance Record' }),
    ).not.toBeInTheDocument();
  });

  test('handles form submission successfully', async () => {
    mockUpdateRecord.mockResolvedValueOnce({});
    renderPage();

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '11000' } });
    fireEvent.change(screen.getByLabelText(/Workshop or Provider/), {
      target: { value: 'New Garage' },
    });
    fireEvent.change(screen.getByLabelText(/Warranty Until Odometer/), {
      target: { value: '22000' },
    });
    submit();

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

  test('updates every editable field and submits them', async () => {
    mockUpdateRecord.mockResolvedValueOnce({});
    renderPage();

    fireEvent.change(screen.getByLabelText(/Maintenance Type/), {
      target: { value: 'tire-rotation' },
    });
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: '2026-06-15' } });
    fireEvent.change(screen.getByLabelText(/Service Cost/), { target: { value: '75.5' } });
    fireEvent.change(screen.getByLabelText(/Provider Phone/), { target: { value: '0999' } });
    fireEvent.change(screen.getByLabelText(/Provider Address/), {
      target: { value: 'New address' },
    });
    fireEvent.change(screen.getByLabelText(/Warranty Until Date/), {
      target: { value: '2028-01-01' },
    });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: 'Updated' } });
    expect(screen.getByText('7/500 characters')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear Photos' }));
    expect(screen.getByTestId('photo-uploader')).toHaveAttribute('data-count', '0');

    submit();

    await waitFor(() => expect(mockUpdateRecord).toHaveBeenCalledTimes(1));
    const [id, payload] = mockUpdateRecord.mock.calls[0];
    expect(id).toBe(mockRecordId);
    expect(payload).toMatchObject({
      reminderTypeId: 'tire-rotation',
      odometer: 10000,
      cost: 75.5,
      currency: 'EUR',
      serviceProviderName: 'Original Garage',
      serviceProviderPhone: '0999',
      serviceProviderAddress: 'New address',
      warrantyUntilOdometer: 20000,
      notes: 'Updated',
      receiptPhotos: [],
    });
    expect((payload.date as Date).toISOString().startsWith('2026-06-15')).toBe(true);
    expect((payload.warrantyUntilDate as Date).toISOString().startsWith('2028-01-01')).toBe(true);
    expect(mockNavigate).toHaveBeenCalledWith(
      'vehicle-detail',
      mockVehicleId,
      undefined,
      'tire-rotation',
    );
  });

  test('falls back to the app currency and omits warranty odometer when cleared', async () => {
    mockUpdateRecord.mockResolvedValueOnce({});
    mockRecords([{ ...mockRecord, currency: undefined }]);
    renderPage();

    fireEvent.change(screen.getByLabelText(/Warranty Until Odometer/), {
      target: { value: '' },
    });
    submit();

    await waitFor(() => expect(mockUpdateRecord).toHaveBeenCalledTimes(1));
    const payload = mockUpdateRecord.mock.calls[0][1];
    expect(payload.currency).toBe('USD');
    expect(payload.warrantyUntilOdometer).toBeUndefined();
  });

  test('handles records without optional fields', async () => {
    mockUpdateRecord.mockResolvedValueOnce({});
    mockRecords([
      {
        id: mockRecordId,
        vehicleId: mockVehicleId,
        reminderTypeId: 'oil-change',
        date: new Date('2026-05-01'),
        odometer: 5000,
      },
    ]);
    renderPage();

    expect(screen.getByLabelText(/Warranty Until Odometer/)).toHaveValue(null);
    expect(screen.getByLabelText(/Service Cost/)).toHaveValue(null);

    fireEvent.change(screen.getByLabelText(/Warranty Until Odometer/), {
      target: { value: '9000' },
    });
    submit();

    await waitFor(() => expect(mockUpdateRecord).toHaveBeenCalledTimes(1));
    const payload = mockUpdateRecord.mock.calls[0][1];
    expect(payload.odometer).toBe(5000);
    expect(payload.warrantyUntilOdometer).toBe(9000);
    expect(payload.cost).toBeUndefined();
    expect(payload.currency).toBeUndefined();
    expect(payload.receiptPhotos).toEqual([]);
  });

  test('keeps stored km values unchanged in miles mode to avoid rounding drift', async () => {
    distanceState.unit = 'mi';
    mockUpdateRecord.mockResolvedValueOnce({});
    renderPage();

    expect(screen.getByLabelText(/Odometer Reading \(mi\)/)).toHaveValue(6214);
    expect(screen.getByLabelText(/Warranty Until Odometer \(mi\)/)).toHaveValue(12427);
    expect(screen.getByText('Enter the current odometer reading in miles')).toBeInTheDocument();

    submit();

    await waitFor(() => expect(mockUpdateRecord).toHaveBeenCalledTimes(1));
    const payload = mockUpdateRecord.mock.calls[0][1];
    expect(payload.odometer).toBe(10000);
    expect(payload.warrantyUntilOdometer).toBe(20000);
  });

  test('converts edited miles values back to km', async () => {
    distanceState.unit = 'mi';
    mockUpdateRecord.mockResolvedValueOnce({});
    renderPage();

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '7000' } });
    fireEvent.change(screen.getByLabelText(/Warranty Until Odometer/), {
      target: { value: '15000' },
    });
    submit();

    await waitFor(() => expect(mockUpdateRecord).toHaveBeenCalledTimes(1));
    const payload = mockUpdateRecord.mock.calls[0][1];
    expect(payload.odometer).toBe(Math.round(7000 * 1.60934));
    expect(payload.warrantyUntilOdometer).toBe(Math.round(15000 * 1.60934));
  });

  test('shows a validation error and does not save', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage();

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '' } });
    submit();

    expect(await screen.findByText(/odometer/i, { selector: '.error-message' })).toBeInTheDocument();
    expect(mockUpdateRecord).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save Changes' })).not.toBeDisabled();
  });

  test('shows a generic error when the update fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockUpdateRecord.mockRejectedValueOnce(new Error('network'));
    renderPage();

    submit();

    expect(
      await screen.findByText('Failed to update maintenance record. Please try again.'),
    ).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith(expect.any(Error));
    expect(screen.getByRole('button', { name: 'Save Changes' })).not.toBeDisabled();
  });

  test('shows saving state and disables actions while the update is pending', async () => {
    let resolveUpdate: () => void = () => {};
    mockUpdateRecord.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveUpdate = resolve;
      }),
    );
    renderPage();

    submit();

    expect(await screen.findByRole('button', { name: 'Saving...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByTestId('photo-uploader')).toHaveAttribute('data-disabled', 'true');

    resolveUpdate();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  });

  test('opens and closes the receipt cap modal', () => {
    renderPage();
    expect(screen.queryByTestId('cap-modal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hit Cap' }));
    expect(screen.getByTestId('cap-modal')).toHaveAttribute('data-reason', 'vehicle-cap');

    fireEvent.click(screen.getByRole('button', { name: 'Close Cap Modal' }));
    expect(screen.queryByTestId('cap-modal')).not.toBeInTheDocument();
  });

  test('uses the matching currency symbol, falling back to $ for unknown currencies', () => {
    (useCurrency as any).mockReturnValue({ currency: 'EUR' });
    const { unmount } = renderPage();
    expect(screen.getByText('€')).toBeInTheDocument();
    unmount();

    (useCurrency as any).mockReturnValue({ currency: 'XXX' });
    renderPage();
    expect(screen.getByText('$')).toBeInTheDocument();
  });

  test('re-syncs the form when a different record is loaded', () => {
    const otherRecord = {
      ...mockRecord,
      id: 'r2',
      odometer: 30000,
      notes: 'Other note',
      warrantyUntilOdometer: undefined,
    };
    mockRecords([mockRecord, otherRecord]);
    const { rerender } = renderPage();
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(10000);

    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: 'Local edit' } });
    rerender(
      <EditMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );
    expect(screen.getByLabelText(/Notes/)).toHaveValue('Local edit');

    rerender(
      <EditMaintenanceRecord vehicleId={mockVehicleId} oilChangeId="r2" onNavigate={mockNavigate} />,
    );
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(30000);
    expect(screen.getByLabelText(/Notes/)).toHaveValue('Other note');
  });

  test('navigates back from the header back button', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });

  test('navigates back on cancel', () => {
    renderPage();
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });
});
