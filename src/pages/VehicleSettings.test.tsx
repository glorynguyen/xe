import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VehicleSettings from './VehicleSettings';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
  useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
  useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('VehicleSettings Page', () => {
  const mockNavigate = vi.fn();
  const mockUpdateVehicle = vi.fn();
  const mockVehicleId = 'v1';
  const mockVehicle = {
    id: mockVehicleId,
    nickname: 'Civic',
    reminderIntervals: { 'oil-change': { km: 5000, days: 180 } },
  };
  const mockReminderTypes = [
    {
      id: 'oil-change',
      name: 'Oil Change',
      icon: '🛢️',
      defaultIntervalKm: 5000,
      defaultIntervalDays: 180,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    (useVehicles as any).mockReturnValue({
      vehicles: [mockVehicle],
      updateVehicle: mockUpdateVehicle,
    });
    (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [],
    });
  });

  test('renders correctly and populates data', () => {
    render(<VehicleSettings vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    expect(screen.getByRole('heading', { name: 'Maintenance Intervals' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Every \(km\)/)).toHaveValue(5000);
    expect(screen.getByLabelText(/Or Every \(days\)/)).toHaveValue(180);
  });

  test('handles form submission successfully', async () => {
    mockUpdateVehicle.mockResolvedValueOnce({});

    render(<VehicleSettings vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/Every \(km\)/), { target: { value: '6000' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() =>
      expect(mockUpdateVehicle).toHaveBeenCalledWith(
        mockVehicleId,
        expect.objectContaining({
          reminderIntervals: expect.objectContaining({
            'oil-change': expect.objectContaining({ km: 6000 }),
          }),
        }),
      ),
    );
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });

  test('navigates back on cancel', () => {
    render(<VehicleSettings vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });

  describe('Average weekly km: Manual / Auto mode', () => {
    // Two readings 7 days apart, 700 km apart -> 700 km/week auto-calculated
    const autoRecords = [
      { id: 'r1', date: new Date('2026-01-01'), odometer: 10000 },
      { id: 'r2', date: new Date('2026-01-08'), odometer: 10700 },
    ];

    const renderWithVehicle = (vehicleOverrides: Record<string, unknown> = {}) => {
      (useVehicles as any).mockReturnValue({
        vehicles: [{ ...mockVehicle, ...vehicleOverrides }],
        updateVehicle: mockUpdateVehicle,
      });
      return render(<VehicleSettings vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    };

    const getWeeklyInput = () => screen.getByLabelText(/per week on average/);
    const queryResetButton = () =>
      screen.queryByRole('button', { name: 'Reset to auto-calculated' });

    beforeEach(() => {
      (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: autoRecords });
      mockUpdateVehicle.mockResolvedValue({});
    });

    test('shows Auto-calculated badge and no reset button by default', () => {
      renderWithVehicle();

      expect(screen.getByText('Auto-calculated')).toBeInTheDocument();
      expect(screen.queryByText('Manually set')).not.toBeInTheDocument();
      expect(queryResetButton()).not.toBeInTheDocument();
    });

    test('shows the auto-calculated value in the input when in Auto mode', () => {
      renderWithVehicle();

      expect(getWeeklyInput()).toHaveValue(700);
      expect(getWeeklyInput()).toHaveAttribute('placeholder', 'Auto-calculated: 700');
    });

    test('shows stored manual value, Manually set badge and reset button when vehicle is manual', () => {
      renderWithVehicle({ isAverageWeeklyKmManual: true, averageWeeklyKm: 300 });

      expect(screen.getByText('Manually set')).toBeInTheDocument();
      expect(screen.queryByText('Auto-calculated')).not.toBeInTheDocument();
      expect(getWeeklyInput()).toHaveValue(300);
      expect(queryResetButton()).toHaveClass(
        'ui-button',
        'ui-button--ghost',
        'settings-km-reset',
      );
    });

    test('switches to Manual mode when the user edits the weekly km input', () => {
      renderWithVehicle();
      expect(screen.getByText('Auto-calculated')).toBeInTheDocument();

      fireEvent.change(getWeeklyInput(), { target: { value: '500' } });

      expect(screen.getByText('Manually set')).toBeInTheDocument();
      expect(screen.queryByText('Auto-calculated')).not.toBeInTheDocument();
      expect(getWeeklyInput()).toHaveValue(500);
      expect(queryResetButton()).toBeInTheDocument();
    });

    test('reset button returns to Auto mode and shows the auto-calculated value', () => {
      renderWithVehicle({ isAverageWeeklyKmManual: true, averageWeeklyKm: 300 });

      fireEvent.click(queryResetButton()!);

      expect(screen.getByText('Auto-calculated')).toBeInTheDocument();
      expect(screen.queryByText('Manually set')).not.toBeInTheDocument();
      expect(getWeeklyInput()).toHaveValue(700);
      expect(queryResetButton()).not.toBeInTheDocument();
    });

    test('reset button does not save or navigate', () => {
      renderWithVehicle({ isAverageWeeklyKmManual: true, averageWeeklyKm: 300 });

      fireEvent.click(queryResetButton()!);

      expect(mockUpdateVehicle).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    test('saving after reset clears the manual value and sets isAverageWeeklyKmManual to false', async () => {
      renderWithVehicle({ isAverageWeeklyKmManual: true, averageWeeklyKm: 300 });

      fireEvent.click(queryResetButton()!);
      fireEvent.submit(screen.getByRole('button', { name: 'Save Settings' }));

      await waitFor(() =>
        expect(mockUpdateVehicle).toHaveBeenCalledWith(
          mockVehicleId,
          expect.objectContaining({
            averageWeeklyKm: undefined,
            isAverageWeeklyKmManual: false,
          }),
        ),
      );
      expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
    });

    test('saving a typed value sets isAverageWeeklyKmManual to true', async () => {
      renderWithVehicle();

      fireEvent.change(getWeeklyInput(), { target: { value: '500' } });
      fireEvent.submit(screen.getByRole('button', { name: 'Save Settings' }));

      await waitFor(() =>
        expect(mockUpdateVehicle).toHaveBeenCalledWith(
          mockVehicleId,
          expect.objectContaining({
            averageWeeklyKm: 500,
            isAverageWeeklyKmManual: true,
          }),
        ),
      );
    });

    test('keeps the stored manual value on save when it is not changed', async () => {
      renderWithVehicle({ isAverageWeeklyKmManual: true, averageWeeklyKm: 300 });

      fireEvent.submit(screen.getByRole('button', { name: 'Save Settings' }));

      await waitFor(() =>
        expect(mockUpdateVehicle).toHaveBeenCalledWith(
          mockVehicleId,
          expect.objectContaining({
            averageWeeklyKm: 300,
            isAverageWeeklyKmManual: true,
          }),
        ),
      );
    });

    test('can toggle Auto -> Manual -> Auto -> Manual', () => {
      renderWithVehicle();

      fireEvent.change(getWeeklyInput(), { target: { value: '400' } });
      expect(screen.getByText('Manually set')).toBeInTheDocument();

      fireEvent.click(queryResetButton()!);
      expect(screen.getByText('Auto-calculated')).toBeInTheDocument();
      expect(getWeeklyInput()).toHaveValue(700);

      fireEvent.change(getWeeklyInput(), { target: { value: '450' } });
      expect(screen.getByText('Manually set')).toBeInTheDocument();
      expect(getWeeklyInput()).toHaveValue(450);
    });
  });
});
