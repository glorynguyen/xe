/**
 * Verify that opening and re-saving a record in miles mode does NOT silently
 * mutate stored km values through the lossy round-trip:
 *   stored km → Math.round(toDisplay) → display mi → Math.round(toStorage) → drifted km
 *
 * Each component that loads a km value, displays it in miles, and writes it
 * back must skip re-conversion when the user has not edited the field.
 *
 * Values chosen to provoke drift:
 *   16091 km → 9999 mi → 16092 km  (drift +1)
 *   50000 km → 31069 mi → 50001 km (drift +1)
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import EditMaintenanceRecord from './EditMaintenanceRecord';
import VehicleSettings from './VehicleSettings';
import ManageReminderTypes from './ManageReminderTypes';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';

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

// All tests in this file run in miles mode
vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'mi', setDistanceUnit: vi.fn() }),
}));

const mockNavigate = vi.fn();

describe('rounding-drift guard – EditMaintenanceRecord (miles mode)', () => {
  const mockUpdateRecord = vi.fn();
  const STORED_KM = 16091; // 16091 km → 9999 mi → 16092 km without guard

  beforeEach(() => {
    vi.clearAllMocks();
    (useMaintenanceRecords as ReturnType<typeof vi.fn>).mockReturnValue({
      maintenanceRecords: [
        {
          id: 'r1',
          vehicleId: 'v1',
          reminderTypeId: 'oil-change',
          date: new Date('2026-05-01'),
          odometer: STORED_KM,
          notes: '',
        },
      ],
      updateMaintenanceRecord: mockUpdateRecord,
    });
    (useVehicles as ReturnType<typeof vi.fn>).mockReturnValue({
      vehicles: [{ id: 'v1', nickname: 'Civic' }],
    });
    (useReminderTypes as ReturnType<typeof vi.fn>).mockReturnValue({
      reminderTypes: [{ id: 'oil-change', name: 'Oil Change', icon: '🛢️' }],
    });
    (useCurrency as ReturnType<typeof vi.fn>).mockReturnValue({ currency: 'USD' });
  });

  test('no-op save preserves original km (does not drift 16091 → 16092)', async () => {
    mockUpdateRecord.mockResolvedValueOnce({});
    render(<EditMaintenanceRecord vehicleId="v1" oilChangeId="r1" onNavigate={mockNavigate} />);

    // The field should show the display-miles value
    expect(screen.getByLabelText(/Odometer Reading/)).toHaveValue(9999);

    // Submit without changing anything
    fireEvent.submit(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(mockUpdateRecord).toHaveBeenCalledWith(
        'r1',
        expect.objectContaining({ odometer: STORED_KM }),
      );
    });
  });

  test('changed odometer converts through toStorage normally', async () => {
    mockUpdateRecord.mockResolvedValueOnce({});
    render(<EditMaintenanceRecord vehicleId="v1" oilChangeId="r1" onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/Odometer Reading/), { target: { value: '10000' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      // 10000 mi × 1.60934 = 16093.4 → rounds to 16093
      expect(mockUpdateRecord).toHaveBeenCalledWith(
        'r1',
        expect.objectContaining({ odometer: 16093 }),
      );
    });
  });
});

describe('rounding-drift guard – VehicleSettings (miles mode)', () => {
  const mockUpdateVehicle = vi.fn();
  const STORED_WEEKLY_KM = 50000; // 50000 km → 31069 mi → 50001 km without guard

  beforeEach(() => {
    vi.clearAllMocks();
    (useVehicles as ReturnType<typeof vi.fn>).mockReturnValue({
      vehicles: [
        {
          id: 'v1',
          nickname: 'Civic',
          reminderIntervals: { 'oil-change': { km: 8000, days: 180 } },
          averageWeeklyKm: STORED_WEEKLY_KM,
          isAverageWeeklyKmManual: true,
        },
      ],
      updateVehicle: mockUpdateVehicle,
    });
    (useReminderTypes as ReturnType<typeof vi.fn>).mockReturnValue({
      reminderTypes: [
        {
          id: 'oil-change',
          name: 'Oil Change',
          icon: '🛢️',
          defaultIntervalKm: 8000,
          defaultIntervalDays: 180,
        },
      ],
    });
    (useMaintenanceRecords as ReturnType<typeof vi.fn>).mockReturnValue({
      maintenanceRecords: [],
    });
  });

  test('no-op save preserves original averageWeeklyKm (does not drift 50000 → 50001)', async () => {
    mockUpdateVehicle.mockResolvedValueOnce({});
    render(<VehicleSettings vehicleId="v1" onNavigate={mockNavigate} />);

    // The field should show display-miles value
    const weeklyInput = screen.getByLabelText(/How many mi do you drive per week/);
    expect(weeklyInput).toHaveValue(31069);

    // Submit without changing anything
    fireEvent.submit(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => {
      expect(mockUpdateVehicle).toHaveBeenCalledWith(
        'v1',
        expect.objectContaining({ averageWeeklyKm: STORED_WEEKLY_KM }),
      );
    });
  });

  test('changed averageWeeklyKm converts through toStorage normally', async () => {
    mockUpdateVehicle.mockResolvedValueOnce({});
    render(<VehicleSettings vehicleId="v1" onNavigate={mockNavigate} />);

    const weeklyInput = screen.getByLabelText(/How many mi do you drive per week/);
    fireEvent.change(weeklyInput, { target: { value: '200' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => {
      // 200 mi × 1.60934 = 321.868 → rounds to 322
      expect(mockUpdateVehicle).toHaveBeenCalledWith(
        'v1',
        expect.objectContaining({ averageWeeklyKm: 322 }),
      );
    });
  });
});

describe('rounding-drift guard – ManageReminderTypes (miles mode)', () => {
  const mockUpdateReminderType = vi.fn().mockResolvedValue(undefined);
  const mockCreateCustomType = vi.fn().mockResolvedValue(undefined);
  const mockDeleteReminderType = vi.fn().mockResolvedValue(undefined);
  const STORED_INTERVAL_KM = 16091; // 16091 km → 9999 mi → 16092 km without guard

  beforeEach(() => {
    vi.clearAllMocks();
    (useReminderTypes as ReturnType<typeof vi.fn>).mockReturnValue({
      reminderTypes: [
        {
          id: 'custom-1',
          name: 'Spark Plugs',
          icon: '🔌',
          isCustom: true,
          defaultIntervalKm: STORED_INTERVAL_KM,
          defaultIntervalDays: 365,
        },
      ],
      loading: false,
      createCustomType: mockCreateCustomType,
      updateReminderType: mockUpdateReminderType,
      deleteReminderType: mockDeleteReminderType,
    });
    (useVehicles as ReturnType<typeof vi.fn>).mockReturnValue({
      vehicles: [],
      loading: false,
    });
  });

  test('no-op edit preserves original defaultIntervalKm (does not drift 16091 → 16092)', async () => {
    render(<ManageReminderTypes onNavigate={mockNavigate} />);

    // Open the edit modal
    fireEvent.click(screen.getByTestId('edit-btn'));
    expect(screen.getByText('Edit Type')).toBeInTheDocument();

    // The km interval field should show display-miles value
    expect(screen.getByLabelText('Default MI')).toHaveValue(9999);

    // Save without changing the km interval
    fireEvent.click(screen.getByText('Save Changes'));

    await waitFor(() => {
      expect(mockUpdateReminderType).toHaveBeenCalledWith(
        'custom-1',
        expect.objectContaining({ defaultIntervalKm: STORED_INTERVAL_KM }),
      );
    });
  });

  test('changed km interval converts through toStorage normally', async () => {
    render(<ManageReminderTypes onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByTestId('edit-btn'));
    fireEvent.change(screen.getByLabelText('Default MI'), { target: { value: '10000' } });
    fireEvent.click(screen.getByText('Save Changes'));

    await waitFor(() => {
      // 10000 mi × 1.60934 = 16093.4 → rounds to 16093
      expect(mockUpdateReminderType).toHaveBeenCalledWith(
        'custom-1',
        expect.objectContaining({ defaultIntervalKm: 16093 }),
      );
    });
  });

  test('repeated no-op edits never accumulate drift', async () => {
    const { unmount } = render(<ManageReminderTypes onNavigate={mockNavigate} />);

    // First open-and-save cycle
    fireEvent.click(screen.getByTestId('edit-btn'));
    fireEvent.click(screen.getByText('Save Changes'));

    await waitFor(() => {
      expect(mockUpdateReminderType).toHaveBeenCalledTimes(1);
      expect(mockUpdateReminderType).toHaveBeenCalledWith(
        'custom-1',
        expect.objectContaining({ defaultIntervalKm: STORED_INTERVAL_KM }),
      );
    });

    unmount();
    mockUpdateReminderType.mockClear();

    // Second cycle – simulate the data returned by the first save
    // The guard should have kept the value at STORED_INTERVAL_KM, so re-render
    // with the same stored value.
    render(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTestId('edit-btn'));
    fireEvent.click(screen.getByText('Save Changes'));

    await waitFor(() => {
      expect(mockUpdateReminderType).toHaveBeenCalledWith(
        'custom-1',
        expect.objectContaining({ defaultIntervalKm: STORED_INTERVAL_KM }),
      );
    });
  });
});
