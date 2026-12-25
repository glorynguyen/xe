import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import MaintenanceTemplates from './MaintenanceTemplates';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
  },
}));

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

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('MaintenanceTemplates Page', () => {
  const mockNavigate = vi.fn();
  const mockAddRecord = vi.fn();

  const reminderTypes = [
    { id: 'oil-change', name: 'Oil Change', icon: 'Oil', isCustom: false },
    { id: 'tire-replacement', name: 'Tire Replacement', icon: 'Tire', isCustom: false },
    { id: 'brake-pads', name: 'Brake Pads', icon: 'Brake', isCustom: false },
    { id: 'battery', name: 'Battery', icon: 'Battery', isCustom: false },
  ];

  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(useVehicles).mockReturnValue({
      vehicles: [
        {
          id: 'v1',
          userId: 'u1',
          nickname: 'Civic',
          model: 'Honda',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      loading: false,
      addVehicle: vi.fn(),
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    });

    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [],
      loading: false,
      addMaintenanceRecord: mockAddRecord,
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    });

    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes,
      loading: false,
      createCustomType: vi.fn(),
      updateReminderType: vi.fn(),
      deleteReminderType: vi.fn(),
    });

    vi.mocked(useCurrency).mockReturnValue({ currency: 'USD', setCurrency: vi.fn() });
  });

  test('renders templates for the selected vehicle', () => {
    render(<MaintenanceTemplates onNavigate={mockNavigate} initialVehicleId="v1" />);

    expect(screen.getByText('Maintenance Templates')).toBeInTheDocument();
    expect(screen.getByText('Create bundled records for Civic')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create 3 Records/ })).toBeInTheDocument();
  });

  test('uses shared buttons for page actions while keeping template cards as radio controls', () => {
    render(<MaintenanceTemplates onNavigate={mockNavigate} initialVehicleId="v1" />);

    const backButton = screen.getByRole('button', { name: /Back/ });
    expect(backButton).toHaveClass('ui-button', 'ui-button--ghost', 'back-btn');

    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(cancelButton).toHaveClass('ui-button', 'ui-button--secondary');

    const createButton = screen.getByRole('button', { name: /Create 3 Records/ });
    expect(createButton).toHaveClass('ui-button', 'ui-button--primary');

    const templateCards = screen.getAllByRole('radio');
    expect(templateCards).toHaveLength(3);
    templateCards.forEach((card) => expect(card).not.toHaveClass('ui-button'));
  });

  test('preserves legacy form styling hooks and native validation after shared field migration', () => {
    render(<MaintenanceTemplates onNavigate={mockNavigate} initialVehicleId="v1" />);

    ['template-vehicle', 'template-date', 'template-odometer', 'template-notes'].forEach((id) => {
      const control = document.getElementById(id);
      expect(control).toBeInTheDocument();
      expect(control?.closest('.ui-form-field')).toHaveClass('form-group', 'templates-form-field');
    });

    expect(document.getElementById('template-date')).toBeRequired();
    expect(document.getElementById('template-odometer')).toBeRequired();
    expect(screen.getByLabelText(/^Date/)).toHaveAttribute('type', 'date');
    expect(screen.getByLabelText(/Odometer/)).toHaveAttribute('type', 'number');
    expect(screen.getByLabelText(/Notes/)).toBeInTheDocument();
  });

  test('creates one maintenance record for each selected template item', async () => {
    mockAddRecord.mockResolvedValue(undefined);

    render(<MaintenanceTemplates onNavigate={mockNavigate} initialVehicleId="v1" />);

    fireEvent.change(screen.getByLabelText(/Odometer/), { target: { value: '25000' } });
    fireEvent.change(screen.getByLabelText(/Total Cost/), { target: { value: '300' } });
    fireEvent.change(screen.getByLabelText(/Notes/), {
      target: { value: 'Full package completed' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create 3 Records/ }));

    await waitFor(() => expect(mockAddRecord).toHaveBeenCalledTimes(3));

    expect(mockAddRecord).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        vehicleId: 'v1',
        reminderTypeId: 'oil-change',
        odometer: 25000,
        cost: 100,
        currency: 'USD',
        notes: 'Logged from Standard Service template: Full package completed',
      }),
    );
    expect(mockAddRecord).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        reminderTypeId: 'tire-replacement',
        cost: 100,
      }),
    );
    expect(mockAddRecord).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        reminderTypeId: 'brake-pads',
        cost: 100,
      }),
    );
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', 'v1', undefined, 'oil-change');
  });

  test('allows removing an item before creating records', async () => {
    mockAddRecord.mockResolvedValue(undefined);

    render(<MaintenanceTemplates onNavigate={mockNavigate} initialVehicleId="v1" />);

    fireEvent.click(screen.getByLabelText(/Brake Pads/));
    fireEvent.change(screen.getByLabelText(/Odometer/), { target: { value: '26000' } });
    fireEvent.click(screen.getByRole('button', { name: /Create 2 Records/ }));

    await waitFor(() => expect(mockAddRecord).toHaveBeenCalledTimes(2));
    expect(mockAddRecord).not.toHaveBeenCalledWith(
      expect.objectContaining({ reminderTypeId: 'brake-pads' }),
    );
  });

  test('prevents creating template records with a lower odometer than history', () => {
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [
        {
          id: 'r1',
          userId: 'u1',
          vehicleId: 'v1',
          reminderTypeId: 'oil-change',
          date: new Date(),
          odometer: 30000,
          createdAt: new Date(),
        },
      ],
      loading: false,
      addMaintenanceRecord: mockAddRecord,
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    });

    render(<MaintenanceTemplates onNavigate={mockNavigate} initialVehicleId="v1" />);

    fireEvent.change(screen.getByLabelText(/Odometer/), { target: { value: '25000' } });
    fireEvent.click(screen.getByRole('button', { name: /Create 3 Records/ }));

    expect(
      screen.getByText(/Odometer reading cannot be lower than previous record/),
    ).toBeInTheDocument();
    expect(mockAddRecord).not.toHaveBeenCalled();
  });
});
