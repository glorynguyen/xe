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
});
