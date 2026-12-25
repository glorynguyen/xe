import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ReactElement } from 'react';
import toast from 'react-hot-toast';
import Today from './Today';
import { useAuth } from '../contexts/AuthContext';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useParts } from '../hooks/useParts';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { SNOOZES_STORAGE_KEY } from '../utils/snoozes';

vi.mock('../contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../hooks/useVehicles', () => ({ useVehicles: vi.fn() }));
vi.mock('../hooks/useMaintenanceRecords', () => ({ useMaintenanceRecords: vi.fn() }));
vi.mock('../hooks/useReminderTypes', () => ({ useReminderTypes: vi.fn() }));
vi.mock('../hooks/useVehicleDocuments', () => ({ useVehicleDocuments: vi.fn() }));
vi.mock('../hooks/useParts', () => ({ useParts: vi.fn() }));
vi.mock('../hooks/useFuelRecords', () => ({ useFuelRecords: vi.fn() }));
vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));
vi.mock('react-hot-toast', () => {
  const toastFn = Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  });
  return { default: toastFn };
});

const NOW = new Date('2026-10-17T09:00:00');
const daysFromNow = (days: number) => new Date(NOW.getTime() + days * 86400000);

const civic = {
  id: 'v1',
  userId: 'local',
  nickname: 'Civic',
  currentOdometer: 42000,
  currentOdometerUpdatedAt: daysFromNow(-1),
  averageWeeklyKm: 0,
  isAverageWeeklyKmManual: true,
  createdAt: new Date('2025-01-01'),
  updatedAt: new Date('2025-01-01'),
};

const oilChange = {
  id: 'oil-change',
  name: 'Oil Change',
  icon: '🛢️',
  isCustom: false,
  defaultIntervalDays: 180,
  defaultIntervalKm: 5000,
};

const overdueOilRecord = {
  id: 'r1',
  vehicleId: 'v1',
  userId: 'local',
  reminderTypeId: 'oil-change',
  date: daysFromNow(-200),
  odometer: 40000,
  createdAt: daysFromNow(-200),
};

describe('Today page', () => {
  const navigate = vi.fn();
  const updateVehicle = vi.fn();

  const mockData = ({
    vehicles = [civic],
    records = [overdueOilRecord],
    documents = [] as unknown[],
  } = {}) => {
    vi.mocked(useVehicles).mockReturnValue({
      vehicles,
      updateVehicle,
      loading: false,
    } as unknown as ReturnType<typeof useVehicles>);
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: records,
      loading: false,
    } as unknown as ReturnType<typeof useMaintenanceRecords>);
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: [oilChange],
      loading: false,
    } as unknown as ReturnType<typeof useReminderTypes>);
    vi.mocked(useVehicleDocuments).mockReturnValue({
      documents,
      loading: false,
    } as unknown as ReturnType<typeof useVehicleDocuments>);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.mocked(useAuth).mockReturnValue({
      user: { displayName: 'Vincent Nguyen' },
    } as unknown as ReturnType<typeof useAuth>);
    vi.mocked(useParts).mockReturnValue({ parts: [] } as unknown as ReturnType<typeof useParts>);
    vi.mocked(useFuelRecords).mockReturnValue({
      fuelRecords: [],
    } as unknown as ReturnType<typeof useFuelRecords>);
    mockData();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('greets the user and counts items that need attention', () => {
    render(<Today onNavigate={navigate} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Good morning, Vincent');
    expect(screen.getByLabelText('1 items need attention')).toHaveTextContent('1 due');
  });

  test('shows an empty state with a call to action when there are no vehicles', () => {
    mockData({ vehicles: [], records: [] });
    render(<Today onNavigate={navigate} />);

    const addVehicleButton = screen.getByTestId('today-add-vehicle-btn');
    expect(addVehicleButton).toHaveClass('ui-button', 'ui-button--primary');
    fireEvent.click(addVehicleButton);
    expect(navigate).toHaveBeenCalledWith('add-vehicle');
  });

  test('lists overdue maintenance and opens a pre-filled record on "Mark done"', () => {
    render(<Today onNavigate={navigate} />);

    const overdue = screen.getByRole('region', { name: /Overdue/ });
    expect(within(overdue).getByText('Oil Change')).toBeInTheDocument();
    expect(within(overdue).getByText('Civic')).toBeInTheDocument();
    expect(within(overdue).getByText(/Overdue by \d+ days/)).toBeInTheDocument();

    const markDoneButton = screen.getByRole('button', { name: 'Mark Oil Change done for Civic' });
    expect(markDoneButton).toHaveClass('ui-button', 'ui-button--primary', 'today-action');
    fireEvent.click(markDoneButton);
    expect(navigate).toHaveBeenCalledWith('add-maintenance-record', 'v1', undefined, 'oil-change');
  });

  test('snoozes an item, persists it, and supports undo from the toast', () => {
    render(<Today onNavigate={navigate} />);

    const snoozeButton = screen.getByRole('button', { name: 'Snooze Oil Change' });
    expect(snoozeButton).toHaveClass('ui-button', 'ui-button--secondary', 'today-action');
    fireEvent.click(snoozeButton);
    const oneWeekButton = screen.getByRole('button', { name: '1 week' });
    expect(oneWeekButton).toHaveClass('ui-button', 'ui-button--ghost', 'today-chip');
    fireEvent.click(oneWeekButton);

    expect(screen.queryByRole('region', { name: /Overdue/ })).not.toBeInTheDocument();
    expect(screen.getByText(/all caught up/)).toBeInTheDocument();
    expect(screen.getByText(/1 snoozed/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(SNOOZES_STORAGE_KEY) ?? '{}')).toHaveProperty(
      'maintenance:v1:oil-change',
    );

    const renderToast = vi.mocked(toast).mock.calls[0][0] as (t: { id: string }) => ReactElement;
    const { getByRole } = render(renderToast({ id: 'toast-1' }));
    const undoButton = getByRole('button', { name: 'Undo' });
    expect(undoButton).toHaveClass('ui-button', 'ui-button--ghost', 'today-toast-undo');
    act(() => {
      fireEvent.click(undoButton);
    });

    expect(toast.dismiss).toHaveBeenCalledWith('toast-1');
    expect(screen.getByRole('region', { name: /Overdue/ })).toBeInTheDocument();
  });

  test('restores all snoozed items with "Show again"', () => {
    localStorage.setItem(
      SNOOZES_STORAGE_KEY,
      JSON.stringify({ 'maintenance:v1:oil-change': daysFromNow(5).toISOString() }),
    );
    render(<Today onNavigate={navigate} />);

    expect(screen.queryByRole('region', { name: /Overdue/ })).not.toBeInTheDocument();
    const showAgainButton = screen.getByRole('button', { name: 'Show again' });
    expect(showAgainButton).toHaveClass('ui-button', 'ui-button--ghost', 'today-link');
    fireEvent.click(showAgainButton);
    expect(screen.getByRole('region', { name: /Overdue/ })).toBeInTheDocument();
  });

  test('shows the all-clear state when nothing is due', () => {
    mockData({
      records: [{ ...overdueOilRecord, date: daysFromNow(-10), odometer: 41900 }],
    });
    render(<Today onNavigate={navigate} />);

    expect(screen.getByRole('status')).toHaveTextContent("You're all caught up");
    expect(screen.getByText(/1 service on/)).toBeInTheDocument();
    const garageLink = screen.getByRole('button', { name: /Go to garage/i });
    expect(garageLink).toHaveClass('ui-button', 'ui-button--ghost', 'today-link');
    fireEvent.click(garageLink);
    expect(navigate).toHaveBeenCalledWith('dashboard');
  });

  test('routes document renewals to the documents page for that vehicle', () => {
    mockData({
      records: [],
      documents: [
        {
          id: 'd1',
          userId: 'local',
          vehicleId: 'v1',
          type: 'insurance',
          title: 'Insurance',
          expiryDate: daysFromNow(5),
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    });
    render(<Today onNavigate={navigate} />);

    expect(screen.getByText(/Expires in \d+ days/)).toBeInTheDocument();
    const renewButton = screen.getByRole('button', { name: 'Renew Insurance' });
    expect(renewButton).toHaveClass('ui-button', 'ui-button--primary', 'today-action');
    fireEvent.click(renewButton);
    expect(navigate).toHaveBeenCalledWith('vehicle-documents', 'v1');
  });

  test('routes low-stock restock actions to parts inventory', () => {
    mockData({ records: [] });
    vi.mocked(useParts).mockReturnValue({
      parts: [
        {
          id: 'p1',
          userId: 'local',
          vehicleId: 'v1',
          name: 'Oil filter',
          quantity: 1,
          minQuantity: 2,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      loading: false,
    } as unknown as ReturnType<typeof useParts>);
    render(<Today onNavigate={navigate} />);

    const restockButton = screen.getByRole('button', { name: 'Restock Oil filter' });
    expect(restockButton).toHaveClass('ui-button', 'ui-button--primary', 'today-action');
    fireEvent.click(restockButton);
    expect(navigate).toHaveBeenCalledWith('parts-inventory');
  });

  test('updates a stale odometer inline', async () => {
    updateVehicle.mockResolvedValue(undefined);
    mockData({
      vehicles: [{ ...civic, currentOdometerUpdatedAt: daysFromNow(-20) }],
      records: [],
    });
    render(<Today onNavigate={navigate} />);

    const input = screen.getByLabelText(/Civic/);
    expect(input).toHaveValue(42000);
    fireEvent.change(input, { target: { value: '42550' } });
    const updateButton = screen.getByRole('button', { name: 'Update' });
    expect(updateButton).toHaveClass('ui-button', 'ui-button--primary', 'today-action');
    const skipButton = screen.getByRole('button', { name: 'Skip' });
    expect(skipButton).toHaveClass('ui-button', 'ui-button--secondary', 'today-action');
    fireEvent.click(updateButton);

    await waitFor(() =>
      expect(updateVehicle).toHaveBeenCalledWith('v1', {
        currentOdometer: 42550,
        currentOdometerUpdatedAt: expect.any(Date),
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('Civic odometer updated');
  });

  test('snoozes stale odometer check-ins when Skip is selected', () => {
    mockData({
      vehicles: [{ ...civic, currentOdometerUpdatedAt: daysFromNow(-20) }],
      records: [],
    });
    render(<Today onNavigate={navigate} />);

    expect(screen.getByLabelText(/Civic/)).toBeInTheDocument();
    const skipButton = screen.getByRole('button', { name: 'Skip' });
    fireEvent.click(skipButton);

    expect(screen.queryByLabelText(/Civic/)).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(SNOOZES_STORAGE_KEY) ?? '{}')).toHaveProperty(
      'odometer:v1',
    );
  });
});
