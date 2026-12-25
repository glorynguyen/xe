import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VehicleDetail from './VehicleDetail';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { describe, test, expect, vi, beforeEach } from 'vitest';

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

vi.mock('../hooks/useFuelRecords', () => ({
  useFuelRecords: vi.fn(),
}));

vi.mock('../components/VehicleTimeline', () => ({
  default: () => <div data-testid="vehicle-timeline">Mocked Timeline</div>,
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../services/maintenance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/maintenance')>();
  return {
    ...actual,
    estimateCurrentOdometer: vi.fn(() => 15000),
  };
});

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('VehicleDetail Page', () => {
  const mockNavigate = vi.fn();
  const mockDeleteVehicle = vi.fn();
  const mockDeleteRecord = vi.fn();
  const mockVehicleId = 'v1';
  const mockVehicle = { id: mockVehicleId, nickname: 'Civic', model: 'Honda', year: 2020 };
  const mockReminderTypes = [
    { id: 'oil-change', name: 'Oil Change', icon: '🛢️' },
    { id: 'tire-rotation', name: 'Tire Rotation', icon: '🛞' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    (useVehicles as any).mockReturnValue({
      vehicles: [mockVehicle],
      updateVehicle: vi.fn(),
      deleteVehicle: mockDeleteVehicle,
      loading: false,
    });
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [],
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });
    (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
    (useCurrency as any).mockReturnValue({ currency: 'USD' });
    (useFuelRecords as any).mockReturnValue({ fuelRecords: [], loading: false });
  });

  test('renders correctly', () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    expect(screen.getAllByText('Civic')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Honda')[0]).toBeInTheDocument();
    expect(screen.getAllByText('2020')[0]).toBeInTheDocument();
  });

  test('uses the shared Button primitive for vehicle header actions', () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    const backButton = screen.getByRole('button', { name: '← Back' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--ghost', 'back-btn');

    expect(screen.getByRole('button', { name: 'Edit Vehicle' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Vehicle' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print / Export History' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use Maintenance Template' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vehicle Settings' })).toBeInTheDocument();

    const headerActions = document.querySelectorAll('.vehicle-actions button');
    expect(headerActions).toHaveLength(5);
    headerActions.forEach((button) => {
      expect(button).toHaveClass('ui-button', 'ui-button--ghost');
    });
  });

  test('shows "Vehicle not found" if vehicle is missing', () => {
    (useVehicles as any).mockReturnValue({ vehicles: [], loading: false });
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    expect(screen.getByText('Vehicle not found')).toBeInTheDocument();
  });

  test('switches tabs and saves to localStorage', () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    const tireTab = screen.getByText('Tire Rotation');
    fireEvent.click(tireTab);

    expect(screen.getByText('Tire Rotation History')).toBeInTheDocument();
    expect(localStorage.getItem('vehicleDetail_activeTab')).toBe('tire-rotation');
  });

  test('opens delete vehicle modal and handles deletion', async () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByTitle('Delete Vehicle'));
    expect(screen.getByText('Delete Vehicle?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mockDeleteVehicle).toHaveBeenCalledWith(mockVehicleId));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('handles record deletion', async () => {
    const mockRecord = {
      id: 'r1',
      vehicleId: mockVehicleId,
      reminderTypeId: 'oil-change',
      date: new Date(),
      odometer: 1000,
    };
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [mockRecord],
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );

    fireEvent.click(screen.getByTitle('Delete Record'));

    expect(screen.getByText('Delete Record?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mockDeleteRecord).toHaveBeenCalledWith('r1'));
  });

  test('navigates to edit vehicle', () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTitle('Edit Vehicle'));
    expect(mockNavigate).toHaveBeenCalledWith('edit-vehicle', mockVehicleId);
  });

  test('navigates to vehicle settings', () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTitle('Vehicle Settings'));
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-settings', mockVehicleId);
  });

  test('renders loading state for vehicles', () => {
    (useVehicles as any).mockReturnValue({ vehicles: [], loading: true });
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    expect(screen.getByText('Loading vehicle data...')).toBeInTheDocument();
  });

  test('renders loading state for records', () => {
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [],
      loading: true,
    });
    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );
    expect(screen.getByText('Loading records...')).toBeInTheDocument();
  });

  test('handles vehicle deletion error', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    mockDeleteVehicle.mockRejectedValue(new Error('Delete failed'));

    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByTitle('Delete Vehicle'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(consoleSpy).toHaveBeenCalled());
    expect(alertSpy).toHaveBeenCalledWith('Failed to delete vehicle');

    consoleSpy.mockRestore();
    alertSpy.mockRestore();
  });

  test('handles record deletion error', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    mockDeleteRecord.mockRejectedValue(new Error('Delete failed'));

    const mockRecord = {
      id: 'r1',
      vehicleId: mockVehicleId,
      reminderTypeId: 'oil-change',
      date: new Date(),
      odometer: 1000,
    };
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [mockRecord],
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );

    fireEvent.click(screen.getByTitle('Delete Record'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(consoleSpy).toHaveBeenCalled());
    expect(alertSpy).toHaveBeenCalledWith('Failed to delete maintenance record');

    consoleSpy.mockRestore();
    alertSpy.mockRestore();
  });

  test('shows empty state when no records for active type', () => {
    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );
    expect(screen.getByText('No records for Oil Change')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Add First Record'));
    expect(mockNavigate).toHaveBeenCalledWith(
      'add-oil-change',
      mockVehicleId,
      undefined,
      'oil-change',
    );
  });

  test('syncs initialReminderTypeId from props', () => {
    const { rerender } = render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );
    expect(screen.getByText('Oil Change History')).toBeInTheDocument();

    rerender(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="tire-rotation"
      />,
    );
    expect(screen.getByText('Tire Rotation History')).toBeInTheDocument();
  });

  test('calculates total spend and displays predictions', () => {
    const mockRecords = [
      {
        id: 'r1',
        vehicleId: mockVehicleId,
        reminderTypeId: 'oil-change',
        date: '2023-01-01',
        odometer: 1000,
        cost: 50,
      },
      {
        id: 'r2',
        vehicleId: mockVehicleId,
        reminderTypeId: 'oil-change',
        date: '2023-02-01',
        odometer: 2000,
        cost: 60,
      },
    ];
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: mockRecords,
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );

    // Total spend should be 110
    expect(screen.getAllByText('$110.00')[0]).toBeInTheDocument();

    // Next service prediction should be visible
    expect(screen.getByText('Next Service Prediction')).toBeInTheDocument();
  });

  test('navigates to add record', () => {
    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );
    fireEvent.click(screen.getByText('+ Add Record'));
    expect(mockNavigate).toHaveBeenCalledWith(
      'add-oil-change',
      mockVehicleId,
      undefined,
      'oil-change',
    );
  });

  test('navigates to manage reminder types', () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTitle('Add Custom Reminder Type'));
    expect(mockNavigate).toHaveBeenCalledWith('manage-reminder-types');
  });

  test('navigates to view maintenance record', () => {
    const mockRecord = {
      id: 'r1',
      vehicleId: mockVehicleId,
      reminderTypeId: 'oil-change',
      date: '2023-01-01',
      odometer: 1000,
      notes: 'Some notes',
    };
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [mockRecord],
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );

    // Click on the record info
    fireEvent.click(screen.getAllByText('Some notes')[0]);
    expect(mockNavigate).toHaveBeenCalledWith('view-maintenance-record', mockVehicleId, 'r1');
  });

  test('renders record notes if present', () => {
    const mockRecord = {
      id: 'r1',
      vehicleId: mockVehicleId,
      reminderTypeId: 'oil-change',
      date: '2023-01-01',
      odometer: 1000,
      notes: 'Special notes',
    };
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [mockRecord],
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );
    expect(screen.getAllByText('Special notes')[0]).toBeInTheDocument();
  });

  test('cancels delete vehicle modal', () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByTitle('Delete Vehicle'));
    expect(screen.getByText('Delete Vehicle?')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText('Delete Vehicle?')).not.toBeInTheDocument();

    // Test backdrop click
    fireEvent.click(screen.getByTitle('Delete Vehicle'));
    fireEvent.mouseDown(document.querySelector('.ui-modal-backdrop') as HTMLElement);
    expect(screen.queryByRole('dialog', { name: 'Delete Vehicle?' })).not.toBeInTheDocument();
  });

  test('cancels delete record modal', () => {
    const mockRecord = {
      id: 'r1',
      vehicleId: mockVehicleId,
      reminderTypeId: 'oil-change',
      date: new Date(),
      odometer: 1000,
    };
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [mockRecord],
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );

    fireEvent.click(screen.getByTitle('Delete Record'));
    expect(screen.getByText('Delete Record?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Delete Record?')).not.toBeInTheDocument();
  });

  test('displays "Due Now" badge when maintenance is due', () => {
    const today = new Date();
    const pastDate = new Date();
    pastDate.setMonth(today.getMonth() - 6); // 6 months ago, should be due if interval is 6 months

    const mockRecords = [
      {
        id: 'r1',
        vehicleId: mockVehicleId,
        reminderTypeId: 'oil-change',
        date: pastDate.toISOString(),
        odometer: 10000,
      },
    ];
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: mockRecords,
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    // Mock reminder type with 180 days interval
    (useReminderTypes as any).mockReturnValue({
      reminderTypes: [
        {
          id: 'oil-change',
          name: 'Oil Change',
          icon: '🛢️',
          defaultIntervalDays: 180,
          defaultIntervalKm: 5000,
        },
      ],
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );

    expect(screen.getByText('Due Now')).toBeInTheDocument();
  });

  test('calculates average weekly mileage from records if not in vehicle', () => {
    const date1 = new Date('2023-01-01');
    const date2 = new Date('2023-01-08'); // 1 week later
    const mockRecords = [
      {
        id: 'r1',
        vehicleId: mockVehicleId,
        reminderTypeId: 'oil-change',
        date: date1.toISOString(),
        odometer: 1000,
      },
      {
        id: 'r2',
        vehicleId: mockVehicleId,
        reminderTypeId: 'oil-change',
        date: date2.toISOString(),
        odometer: 1200,
      },
    ];
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: mockRecords,
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    // Vehicle has no averageWeeklyKm
    (useVehicles as any).mockReturnValue({
      vehicles: [{ id: mockVehicleId, nickname: 'Civic' }],
      deleteVehicle: mockDeleteVehicle,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );

    // 200 km in 1 week = 200 km/week
    expect(screen.getAllByText('200 km')[0]).toBeInTheDocument();
  });

  test('navigates to dashboard via back button', () => {
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByText('← Back'));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('navigates to edit record', () => {
    const mockRecord = {
      id: 'r1',
      vehicleId: mockVehicleId,
      reminderTypeId: 'oil-change',
      date: '2023-01-01',
      odometer: 1000,
    };
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [mockRecord],
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );
    fireEvent.click(screen.getByTitle('Edit Record'));
    expect(mockNavigate).toHaveBeenCalledWith('edit-oil-change', mockVehicleId, 'r1');
  });

  test('cancels delete record modal via overlay click', () => {
    const mockRecord = {
      id: 'r1',
      vehicleId: mockVehicleId,
      reminderTypeId: 'oil-change',
      date: new Date(),
      odometer: 1000,
    };
    (useMaintenanceRecords as any).mockReturnValue({
      maintenanceRecords: [mockRecord],
      deleteMaintenanceRecord: mockDeleteRecord,
      loading: false,
    });

    render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );

    fireEvent.click(screen.getByTitle('Delete Record'));
    expect(screen.getByText('Delete Record?')).toBeInTheDocument();

    // Click backdrop
    fireEvent.mouseDown(document.querySelector('.ui-modal-backdrop') as HTMLElement);
    expect(screen.queryByRole('dialog', { name: 'Delete Record?' })).not.toBeInTheDocument();
  });

  test('renders fallback icon for reminder types', () => {
    const reminderTypesNoIcon = [{ id: 'oil-change', name: 'Oil Change' }];
    (useReminderTypes as any).mockReturnValue({ reminderTypes: reminderTypesNoIcon });
    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);
    expect(screen.getByText('🔧')).toBeInTheDocument();
  });

  test('does not sync if initialReminderTypeId becomes undefined', () => {
    const { rerender } = render(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId="oil-change"
      />,
    );
    expect(screen.getByText('Oil Change History')).toBeInTheDocument();

    // Rerender with undefined - should stay on oil-change
    rerender(
      <VehicleDetail
        vehicleId={mockVehicleId}
        onNavigate={mockNavigate}
        initialReminderTypeId={undefined}
      />,
    );
    expect(screen.getByText('Oil Change History')).toBeInTheDocument();
  });

  test('handles vehicle not found by navigating back', () => {
    (useVehicles as any).mockReturnValue({ vehicles: [], loading: false });
    render(<VehicleDetail vehicleId="non-existent" onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByText('Back to Dashboard'));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('allows inline updating the odometer from vehicle details', async () => {
    const mockUpdateVehicle = vi.fn().mockResolvedValue(undefined);
    (useVehicles as any).mockReturnValue({
      vehicles: [mockVehicle],
      updateVehicle: mockUpdateVehicle,
      loading: false,
    });

    render(<VehicleDetail vehicleId={mockVehicleId} onNavigate={mockNavigate} />);

    // Odometer display should show the mocked 15,000 km
    expect(screen.getAllByText('15,000 km')[0]).toBeInTheDocument();

    // Click edit button
    const editBtn = screen.getByLabelText('Update Odometer for Civic');
    fireEvent.click(editBtn);

    // Edit form should be open with input
    const input = screen.getByLabelText('New odometer reading') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input.value).toBe('15000');

    // Change value
    fireEvent.change(input, { target: { value: '16200' } });

    // Submit form
    const form = input.closest('form');
    fireEvent.submit(form!);

    // Wait for updateVehicle to be called
    await waitFor(() => {
      expect(mockUpdateVehicle).toHaveBeenCalledWith('v1', {
        currentOdometer: 16200,
        currentOdometerUpdatedAt: expect.any(Date),
      });
    });

    // Toast success should be called
    const toast = (await import('react-hot-toast')).default;
    expect(toast.success).toHaveBeenCalledWith('Odometer updated!');
  });
});
