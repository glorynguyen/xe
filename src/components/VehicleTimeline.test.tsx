import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import VehicleTimeline from './VehicleTimeline';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useReminderTypes } from '../hooks/useReminderTypes';

vi.mock('../hooks/useMaintenanceRecords');
vi.mock('../hooks/useFuelRecords');
vi.mock('../hooks/useVehicleDocuments');
vi.mock('../hooks/useReminderTypes');
vi.mock('../hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'USD' }),
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('VehicleTimeline', () => {
  const mockOnNavigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: [{ id: 'type1', name: 'Oil Change', icon: '🛢️', isCustom: false }],
      loading: false,
      createCustomType: vi.fn(),
      updateReminderType: vi.fn(),
      deleteReminderType: vi.fn(),
    });

    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [
        {
          id: 'm1',
          vehicleId: 'v1',
          userId: 'u1',
          reminderTypeId: 'type1',
          date: new Date('2023-01-15T10:00:00Z'),
          odometer: 50000,
          cost: 100,
          createdAt: new Date(),
        },
      ],
      loading: false,
      addMaintenanceRecord: vi.fn(),
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    });

    vi.mocked(useFuelRecords).mockReturnValue({
      fuelRecords: [
        {
          id: 'f1',
          vehicleId: 'v1',
          userId: 'u1',
          date: new Date('2023-01-20T10:00:00Z'),
          odometer: 50200,
          liters: 40,
          totalCost: 60,
          fullTank: true,
          createdAt: new Date(),
        },
      ],
      loading: false,
      addFuelRecord: vi.fn(),
      deleteFuelRecord: vi.fn(),
    });

    vi.mocked(useVehicleDocuments).mockReturnValue({
      documents: [
        {
          id: 'd1',
          userId: 'u1',
          vehicleId: 'v1',
          type: 'insurance',
          title: 'Car Insurance',
          issueDate: new Date('2023-01-01T10:00:00Z'),
          expiryDate: new Date('2024-01-01T10:00:00Z'),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      loading: false,
      addDocument: vi.fn(),
      updateDocument: vi.fn(),
      deleteDocument: vi.fn(),
    });
  });

  it('renders loading state initially if data is loading', () => {
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [],
      loading: true,
      addMaintenanceRecord: vi.fn(),
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    });

    render(<VehicleTimeline vehicleId="v1" onNavigate={mockOnNavigate} />);
    expect(screen.getByText('Loading timeline...')).toBeInTheDocument();
  });

  it('renders timeline items in reverse chronological order', () => {
    render(<VehicleTimeline vehicleId="v1" onNavigate={mockOnNavigate} />);

    // Dates are Jan 20 (Fuel), Jan 15 (Maintenance), Jan 1 (Document)
    const items = screen.getAllByTestId('timeline-item-title');
    expect(items[0]).toHaveTextContent('Fueling');
    expect(items[1]).toHaveTextContent('Oil Change');
    expect(items[2]).toHaveTextContent('Car Insurance');
  });

  it('filters by category correctly', () => {
    render(<VehicleTimeline vehicleId="v1" onNavigate={mockOnNavigate} />);

    // Check initial state (all)
    expect(screen.getByText('Fueling')).toBeInTheDocument();
    expect(screen.getByText('Oil Change')).toBeInTheDocument();

    // Filter by maintenance
    fireEvent.click(screen.getByText('Maintenance'));
    expect(screen.queryByText('Fueling')).not.toBeInTheDocument();
    expect(screen.getByText('Oil Change')).toBeInTheDocument();

    // Filter by fuel
    fireEvent.click(screen.getByText('Fuel'));
    expect(screen.getByText('Fueling')).toBeInTheDocument();
    expect(screen.queryByText('Oil Change')).not.toBeInTheDocument();

    // Filter by document
    fireEvent.click(screen.getByText('Documents'));
    expect(screen.queryByText('Fueling')).not.toBeInTheDocument();
    expect(screen.getByText('Car Insurance')).toBeInTheDocument();
  });

  it('navigates to the correct page when an item is clicked', () => {
    render(<VehicleTimeline vehicleId="v1" onNavigate={mockOnNavigate} />);

    // Click on maintenance item (index 1)
    const items = within(screen.getByTestId('timeline-list')).getAllByRole('button');
    fireEvent.click(items[1]);
    expect(mockOnNavigate).toHaveBeenCalledWith('view-maintenance-record', 'v1', 'm1');

    // Click on fuel item (index 0)
    fireEvent.click(items[0]);
    expect(mockOnNavigate).toHaveBeenCalledWith('fuel-tracker', 'v1');

    // Click on document item (index 2)
    fireEvent.click(items[2]);
    expect(mockOnNavigate).toHaveBeenCalledWith('vehicle-documents', 'v1');
  });
});
