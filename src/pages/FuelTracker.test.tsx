import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import toast from 'react-hot-toast';
import FuelTracker from './FuelTracker';
import { useCurrency } from '../hooks/useCurrency';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useVehicles } from '../hooks/useVehicles';
import { FuelRecord, Vehicle } from '../types';

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../hooks/useFuelRecords', () => ({
  useFuelRecords: vi.fn(),
}));

vi.mock('../hooks/useCurrency', () => ({
  useCurrency: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

const mockVehicles: Vehicle[] = [
  { id: 'v1', userId: 'u1', nickname: 'Civic', createdAt: new Date(), updatedAt: new Date() },
  { id: 'v2', userId: 'u1', nickname: 'RAV4', createdAt: new Date(), updatedAt: new Date() },
];

const mockFuelRecords: FuelRecord[] = [
  {
    id: 'f1',
    vehicleId: 'v1',
    userId: 'u1',
    date: new Date('2024-01-01'),
    odometer: 10000,
    liters: 30,
    totalCost: 45,
    fullTank: true,
    createdAt: new Date(),
  },
  {
    id: 'f2',
    vehicleId: 'v1',
    userId: 'u1',
    date: new Date('2024-01-10'),
    odometer: 10450,
    liters: 30,
    totalCost: 48,
    fullTank: true,
    notes: 'Mostly highway',
    createdAt: new Date(),
  },
  {
    id: 'f3',
    vehicleId: 'v2',
    userId: 'u1',
    date: new Date('2024-01-12'),
    odometer: 20000,
    liters: 40,
    totalCost: 70,
    fullTank: true,
    createdAt: new Date(),
  },
];

describe('FuelTracker Page', () => {
  const mockNavigate = vi.fn();
  const mockAddFuelRecord = vi.fn();
  const mockDeleteFuelRecord = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useCurrency).mockReturnValue({ currency: 'USD', setCurrency: vi.fn() });
    vi.mocked(useVehicles).mockReturnValue({
      vehicles: mockVehicles,
      loading: false,
      addVehicle: vi.fn(),
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    });
    vi.mocked(useFuelRecords).mockReturnValue({
      fuelRecords: mockFuelRecords,
      loading: false,
      addFuelRecord: mockAddFuelRecord,
      deleteFuelRecord: mockDeleteFuelRecord,
    });
  });

  test('renders fuel summary and calculated efficiency', () => {
    render(<FuelTracker onNavigate={mockNavigate} />);

    expect(screen.getByRole('heading', { name: 'Fuel Tracker' })).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('100.0 L')).toBeInTheDocument();
    expect(screen.getByText('15.0 km/L')).toBeInTheDocument();
    expect(screen.getByText('$163.00')).toBeInTheDocument();
    expect(screen.getByText('Mostly highway')).toBeInTheDocument();
  });

  test('filters fuel records by vehicle', () => {
    render(<FuelTracker onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText('Filter fuel records by vehicle'), {
      target: { value: 'v2' },
    });

    expect(screen.getByLabelText('Fuel summary')).toHaveTextContent('40.0 L');
    expect(screen.queryByText('Mostly highway')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Fuel history')).toHaveTextContent('Not enough data');
  });

  test('submits a validated fuel fill-up', async () => {
    render(<FuelTracker onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText('Vehicle'), { target: { value: 'v2' } });
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: '2024-02-01' } });
    fireEvent.change(screen.getByLabelText(/^Odometer/), { target: { value: '20500' } });
    fireEvent.change(screen.getByLabelText(/^Liters/), { target: { value: '35.5' } });
    fireEvent.change(screen.getByLabelText('Total Cost'), { target: { value: '61.25' } });
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Shell station' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Fill-up' }));

    await waitFor(() => {
      expect(mockAddFuelRecord).toHaveBeenCalledWith({
        vehicleId: 'v2',
        date: new Date('2024-02-01'),
        odometer: 20500,
        liters: 35.5,
        totalCost: 61.25,
        fullTank: true,
        notes: 'Shell station',
      });
    });
    expect(toast.success).toHaveBeenCalledWith('Fuel fill-up saved.');
  });

  test('shows empty vehicle state with add vehicle action', () => {
    vi.mocked(useVehicles).mockReturnValue({
      vehicles: [],
      loading: false,
      addVehicle: vi.fn(),
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    });
    vi.mocked(useFuelRecords).mockReturnValue({
      fuelRecords: [],
      loading: false,
      addFuelRecord: mockAddFuelRecord,
      deleteFuelRecord: mockDeleteFuelRecord,
    });

    render(<FuelTracker onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add Vehicle' }));
    expect(mockNavigate).toHaveBeenCalledWith('add-vehicle');
  });

  test('deletes a fuel record from history', () => {
    render(<FuelTracker onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByLabelText(/Delete fuel record for Civic on Jan 10, 2024/));
    expect(mockDeleteFuelRecord).toHaveBeenCalledWith('f2');
  });
});
