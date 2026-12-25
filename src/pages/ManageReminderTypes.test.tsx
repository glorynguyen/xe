import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ManageReminderTypes from './ManageReminderTypes';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicles } from '../hooks/useVehicles';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockUser = { uid: 'user123' };

vi.mock('../hooks/useReminderTypes', () => ({
  useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, loading: false, signIn: vi.fn(), signOut: vi.fn() }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

const renderWithProviders = (ui: React.ReactElement) => {
  return render(ui);
};

describe('ManageReminderTypes Page', () => {
  const mockNavigate = vi.fn();
  const mockReminderTypes = [
    { id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false },
    { id: 'custom-1', name: 'Spark Plugs', icon: '🔌', isCustom: true },
  ];
  const mockVehicles = [
    { id: 'v1', nickname: 'Car 1' },
    { id: 'v2', nickname: 'Car 2' },
  ];
  const mockCreateCustomType = vi.fn().mockResolvedValue(undefined);
  const mockUpdateReminderType = vi.fn().mockResolvedValue(undefined);
  const mockDeleteReminderType = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: mockReminderTypes,
      loading: false,
      createCustomType: mockCreateCustomType,
      updateReminderType: mockUpdateReminderType,
      deleteReminderType: mockDeleteReminderType,
    } as unknown as ReturnType<typeof useReminderTypes>);
    vi.mocked(useVehicles).mockReturnValue({
      vehicles: mockVehicles,
      loading: false,
    } as unknown as ReturnType<typeof useVehicles>);
  });

  test('renders correctly', () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    expect(screen.getByRole('heading', { name: 'Maintenance Types' })).toBeInTheDocument();
    expect(screen.getByText('Oil Change')).toBeInTheDocument();
    expect(screen.getByText('Spark Plugs')).toBeInTheDocument();
  });

  test('uses shared button variants for page and item actions', () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);

    expect(screen.getByText('← Back')).toHaveClass('ui-button', 'ui-button--ghost');
    expect(screen.getByTestId('add-reminder-type-btn')).toHaveClass(
      'ui-button',
      'ui-button--primary',
      'manage-reminder-types__add-button',
    );
    screen.getAllByTestId('edit-btn').forEach((editButton) => {
      expect(editButton).toHaveClass(
        'ui-button',
        'ui-button--ghost',
        'manage-reminder-types__icon-button',
      );
    });
    expect(screen.getByTestId('delete-btn')).toHaveClass(
      'ui-button',
      'ui-button--ghost',
      'manage-reminder-types__icon-button--danger',
    );
  });

  test('exposes accessible names for icon-only actions', () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);

    expect(screen.getByRole('button', { name: 'Edit Type: Oil Change' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete: Spark Plugs' })).toBeInTheDocument();
  });

  test('opens add modal', () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTestId('add-reminder-type-btn'));
    expect(screen.getByText('Add New Maintenance Type')).toBeInTheDocument();
    expect(screen.getByLabelText('Specific Vehicle (Optional)')).toBeInTheDocument();
  });

  test('handles adding a new type with minimum details', async () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTestId('add-reminder-type-btn'));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Brakes' } });
    fireEvent.click(screen.getByText('Save Type'));

    await waitFor(() => {
      expect(mockCreateCustomType).toHaveBeenCalledWith('Brakes', '🔧', {
        km: undefined,
        days: undefined,
        vehicleId: undefined,
      });
    });
  });

  test('handles adding a new type with vehicle selection', async () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTestId('add-reminder-type-btn'));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Differential Oil' } });
    fireEvent.change(screen.getByLabelText('Specific Vehicle (Optional)'), {
      target: { value: 'v1' },
    });
    fireEvent.click(screen.getByText('Save Type'));

    await waitFor(() => {
      expect(mockCreateCustomType).toHaveBeenCalledWith('Differential Oil', '🔧', {
        km: undefined,
        days: undefined,
        vehicleId: 'v1',
      });
    });
  });

  test('handles deleting a custom type', async () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    const deleteBtns = screen.getAllByTestId('delete-btn');
    // Only custom-1 has a delete button
    fireEvent.click(deleteBtns[0]);

    expect(screen.getByText('Delete Type?')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Delete'));

    await waitFor(() => {
      expect(mockDeleteReminderType).toHaveBeenCalledWith('custom-1');
    });
  });

  test('navigates back to dashboard', () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByText('← Back'));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('renders loading state', () => {
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: [],
      loading: true,
      createCustomType: mockCreateCustomType,
      updateReminderType: mockUpdateReminderType,
      deleteReminderType: mockDeleteReminderType,
    } as unknown as ReturnType<typeof useReminderTypes>);
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  test('renders correctly with badges and intervals', () => {
    const complexReminderTypes = [
      {
        id: 'oil-change',
        name: 'Oil Change',
        icon: '🛢️',
        isCustom: false,
        defaultIntervalKm: 10000,
        defaultIntervalDays: 180,
      },
      { id: 'custom-2', name: 'Vehicle Type', icon: '', isCustom: true, vehicleId: 'v1' },
    ];
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: complexReminderTypes,
      loading: false,
      createCustomType: mockCreateCustomType,
      updateReminderType: mockUpdateReminderType,
      deleteReminderType: mockDeleteReminderType,
    } as unknown as ReturnType<typeof useReminderTypes>);

    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    expect(screen.getByText('System')).toBeInTheDocument();
    expect(screen.getByText('10,000 km / 180 days')).toBeInTheDocument();
    expect(screen.getByText('Car 1')).toBeInTheDocument(); // Vehicle nickname badge
  });

  test('opens add modal and closes it via cancel', () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTestId('add-reminder-type-btn'));
    expect(screen.getByText('Add New Maintenance Type')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText('Add New Maintenance Type')).not.toBeInTheDocument();
  });

  test('closes modal by clicking overlay', () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTestId('add-reminder-type-btn'));

    fireEvent.mouseDown(document.querySelector('.ui-modal-backdrop') as HTMLElement);

    expect(screen.queryByRole('dialog', { name: 'Add New Maintenance Type' })).not.toBeInTheDocument();
  });

  test('prevents adding a type with empty name', async () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTestId('add-reminder-type-btn'));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByText('Save Type'));

    expect(mockCreateCustomType).not.toHaveBeenCalled();
  });

  test('handles adding a new type with full details', async () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByTestId('add-reminder-type-btn'));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Brakes' } });
    fireEvent.change(screen.getByLabelText('Icon (Emoji)'), { target: { value: '🚗' } });
    fireEvent.change(screen.getByLabelText('Default KM'), { target: { value: '20000' } });
    fireEvent.change(screen.getByLabelText('Default Days'), { target: { value: '730' } });
    fireEvent.change(screen.getByLabelText('Specific Vehicle (Optional)'), {
      target: { value: 'v2' },
    });

    fireEvent.click(screen.getByText('Save Type'));

    await waitFor(() => {
      expect(mockCreateCustomType).toHaveBeenCalledWith('Brakes', '🚗', {
        km: 20000,
        days: 730,
        vehicleId: 'v2',
      });
    });
    expect(screen.queryByText('Add New Maintenance Type')).not.toBeInTheDocument();
  });

  test('opens edit modal and updates a type with all fields', async () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    const editBtns = screen.getAllByTestId('edit-btn');
    fireEvent.click(editBtns[1]); // Edit Spark Plugs

    expect(screen.getByText('Edit Type')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Updated Plugs' } });
    fireEvent.change(screen.getByLabelText('Default KM'), { target: { value: '50000' } });
    fireEvent.change(screen.getByLabelText('Default Days'), { target: { value: '365' } });
    fireEvent.change(screen.getByLabelText('Specific Vehicle (Optional)'), {
      target: { value: 'v1' },
    });
    fireEvent.click(screen.getByText('Save Changes'));

    await waitFor(() => {
      expect(mockUpdateReminderType).toHaveBeenCalledWith('custom-1', {
        name: 'Updated Plugs',
        icon: '🔌',
        vehicleId: 'v1',
        defaultIntervalKm: 50000,
        defaultIntervalDays: 365,
      });
    });

    await waitFor(() => {
      expect(screen.queryByText('Edit Type')).not.toBeInTheDocument();
    });
  });

  test('opens edit modal for type with no icon', async () => {
    const typeNoIcon = { id: 'no-icon', name: 'No Icon', icon: '', isCustom: true };
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: [typeNoIcon],
      loading: false,
      createCustomType: mockCreateCustomType,
      updateReminderType: mockUpdateReminderType,
      deleteReminderType: mockDeleteReminderType,
    } as unknown as ReturnType<typeof useReminderTypes>);
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);

    const editBtn = screen.getByTestId('edit-btn');
    fireEvent.click(editBtn);

    expect(screen.getByLabelText('Icon (Emoji)')).toHaveValue('🔧');
  });

  test('opens edit modal for type with intervals', async () => {
    const typeWithIntervals = {
      id: 'with-intervals',
      name: 'With Intervals',
      icon: '⏲️',
      isCustom: true,
      defaultIntervalKm: 15000,
      defaultIntervalDays: 365,
    };
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: [typeWithIntervals],
      loading: false,
      createCustomType: mockCreateCustomType,
      updateReminderType: mockUpdateReminderType,
      deleteReminderType: mockDeleteReminderType,
    } as unknown as ReturnType<typeof useReminderTypes>);
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByTestId('edit-btn'));

    expect(screen.getByLabelText('Default KM')).toHaveValue(15000);
    expect(screen.getByLabelText('Default Days')).toHaveValue(365);
  });

  test('prevents updating a type with empty name', async () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    const editBtns = screen.getAllByTestId('edit-btn');
    fireEvent.click(editBtns[1]);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Save Changes'));

    expect(mockUpdateReminderType).not.toHaveBeenCalled();
  });

  test('handles deleting a custom type and cancellation', async () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    const deleteBtns = screen.getAllByTestId('delete-btn');
    fireEvent.click(deleteBtns[0]);

    expect(screen.getByText('Delete Type?')).toBeInTheDocument();

    // Test cancel
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Delete Type?')).not.toBeInTheDocument();
    expect(mockDeleteReminderType).not.toHaveBeenCalled();

    // Re-open and delete
    fireEvent.click(deleteBtns[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(mockDeleteReminderType).toHaveBeenCalledWith('custom-1');
    });
    expect(screen.queryByText('Delete Type?')).not.toBeInTheDocument();
  });

  test('closes delete modal via overlay', () => {
    renderWithProviders(<ManageReminderTypes onNavigate={mockNavigate} />);
    const deleteBtns = screen.getAllByTestId('delete-btn');
    fireEvent.click(deleteBtns[0]);

    fireEvent.mouseDown(document.querySelector('.ui-modal-backdrop') as HTMLElement);

    expect(screen.queryByRole('dialog', { name: 'Delete Type?' })).not.toBeInTheDocument();
  });
});
