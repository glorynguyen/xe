import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import LogSheet, { LAST_LOG_VEHICLE_STORAGE_KEY } from './LogSheet';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';

vi.mock('../hooks/useVehicles', () => ({ useVehicles: vi.fn() }));
vi.mock('../hooks/useMaintenanceRecords', () => ({ useMaintenanceRecords: vi.fn() }));
vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const makeVehicle = (id: string, nickname: string, currentOdometer?: number) => ({
  id,
  userId: 'local',
  nickname,
  currentOdometer,
  createdAt: new Date('2025-01-01'),
  updatedAt: new Date('2025-01-01'),
});

describe('LogSheet', () => {
  const onClose = vi.fn();
  const onNavigate = vi.fn();
  const updateVehicle = vi.fn();

  const mockVehicles = (vehicles: ReturnType<typeof makeVehicle>[]) => {
    vi.mocked(useVehicles).mockReturnValue({
      vehicles,
      updateVehicle,
      loading: false,
    } as unknown as ReturnType<typeof useVehicles>);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockVehicles([makeVehicle('v1', 'Civic', 42000), makeVehicle('v2', 'Vespa')]);
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [],
    } as unknown as ReturnType<typeof useMaintenanceRecords>);
  });

  test('opens as an accessible dialog with log options', () => {
    render(<LogSheet onClose={onClose} onNavigate={onNavigate} />);

    expect(screen.getByRole('dialog', { name: 'Log something' })).toBeInTheDocument();
    expect(screen.getByTestId('log-service-btn')).toBeInTheDocument();
    expect(screen.getByTestId('log-fuel-btn')).toBeInTheDocument();
    expect(screen.getByTestId('log-odometer-btn')).toBeInTheDocument();
    expect(screen.getByTestId('log-document-btn')).toBeInTheDocument();
  });

  test('defaults to the vehicle in context and navigates with it', () => {
    render(<LogSheet onClose={onClose} onNavigate={onNavigate} contextVehicleId="v2" />);

    expect(screen.getByRole('radio', { name: 'Vespa' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('log-service-btn'));

    expect(onNavigate).toHaveBeenCalledWith('add-maintenance-record', 'v2');
    expect(onClose).toHaveBeenCalled();
    expect(localStorage.getItem(LAST_LOG_VEHICLE_STORAGE_KEY)).toBe('v2');
  });

  test('remembers the last vehicle used and lets the user switch', () => {
    localStorage.setItem(LAST_LOG_VEHICLE_STORAGE_KEY, 'v2');
    render(<LogSheet onClose={onClose} onNavigate={onNavigate} />);

    expect(screen.getByRole('radio', { name: 'Vespa' })).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('radio', { name: 'Civic' }));
    fireEvent.click(screen.getByTestId('log-fuel-btn'));
    expect(onNavigate).toHaveBeenCalledWith('fuel-tracker', 'v1');
  });

  test('routes documents to the documents page for the chosen vehicle', () => {
    render(<LogSheet onClose={onClose} onNavigate={onNavigate} />);

    fireEvent.click(screen.getByTestId('log-document-btn'));
    expect(onNavigate).toHaveBeenCalledWith('vehicle-documents', 'v1');
  });

  test('updates the odometer inline without leaving the sheet flow', async () => {
    updateVehicle.mockResolvedValue(undefined);
    render(<LogSheet onClose={onClose} onNavigate={onNavigate} />);

    fireEvent.click(screen.getByTestId('log-odometer-btn'));
    expect(screen.getByRole('dialog', { name: 'Update odometer' })).toBeInTheDocument();

    const input = screen.getByLabelText(/Current reading for Civic/);
    expect(input).toHaveValue(42000);
    fireEvent.change(input, { target: { value: '42800' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save reading' }));

    await waitFor(() =>
      expect(updateVehicle).toHaveBeenCalledWith('v1', {
        currentOdometer: 42800,
        currentOdometerUpdatedAt: expect.any(Date),
      }),
    );
    expect(onClose).toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  test('can go back from the odometer step', () => {
    render(<LogSheet onClose={onClose} onNavigate={onNavigate} />);

    fireEvent.click(screen.getByTestId('log-odometer-btn'));
    fireEvent.click(screen.getByRole('button', { name: 'Back to log options' }));
    expect(screen.getByRole('dialog', { name: 'Log something' })).toBeInTheDocument();
  });

  test('prompts to add a vehicle when none exist', () => {
    mockVehicles([]);
    render(<LogSheet onClose={onClose} onNavigate={onNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: '+ Add vehicle' }));
    expect(onNavigate).toHaveBeenCalledWith('add-vehicle', undefined);
  });

  test('closes from the close button', () => {
    render(<LogSheet onClose={onClose} onNavigate={onNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
