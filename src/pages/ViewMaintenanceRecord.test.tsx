import { render, screen, fireEvent } from '@testing-library/react';
import ViewMaintenanceRecord from './ViewMaintenanceRecord';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach } from 'vitest';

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

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('ViewMaintenanceRecord Page', () => {
  const mockNavigate = vi.fn();
  const mockVehicleId = 'v1';
  const mockRecordId = 'r1';
  const mockRecord = {
    id: mockRecordId,
    vehicleId: mockVehicleId,
    reminderTypeId: 'oil-change',
    date: new Date('2026-05-01'),
    odometer: 10000,
    cost: 50,
    serviceProviderName: 'Honda Service Center',
    serviceProviderPhone: '+84 90 123 4567',
    serviceProviderAddress: '123 Nguyen Trai',
    warrantyUntilDate: new Date('2099-05-01'),
    warrantyUntilOdometer: 25000,
    notes: 'Test note',
  };
  const mockReminderTypes = [{ id: 'oil-change', name: 'Oil Change', icon: '🛢️' }];

  beforeEach(() => {
    vi.clearAllMocks();
    (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: [mockRecord] });
    (useVehicles as any).mockReturnValue({ vehicles: [{ id: mockVehicleId, nickname: 'Civic' }] });
    (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
    (useCurrency as any).mockReturnValue({ currency: 'USD' });
  });

  test('renders correctly', () => {
    render(
      <ViewMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Record Details' })).toBeInTheDocument();
    expect(screen.getByText('10,000 km')).toBeInTheDocument();
    expect(screen.getByText('$50.00')).toBeInTheDocument();
    expect(screen.getByText('Honda Service Center')).toBeInTheDocument();
    expect(screen.getByText('+84 90 123 4567')).toBeInTheDocument();
    expect(screen.getByText('123 Nguyen Trai')).toBeInTheDocument();
    expect(screen.getByText('Warranty Active')).toBeInTheDocument();
    expect(screen.getByText('25,000 km')).toBeInTheDocument();
    expect(screen.getByText('Test note')).toBeInTheDocument();
  });

  test('shows a back action when the record is unavailable', () => {
    (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: [] });

    render(
      <ViewMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );

    const backButton = screen.getByRole('button', { name: 'Back' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--ghost', 'back-btn');
    fireEvent.click(backButton);
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });

  test('shows a back action when the vehicle is unavailable', () => {
    (useVehicles as any).mockReturnValue({ vehicles: [] });

    render(
      <ViewMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );

    const backButton = screen.getByRole('button', { name: 'Back' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--ghost', 'back-btn');
    fireEvent.click(backButton);
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });

  test('navigates to edit record', () => {
    render(
      <ViewMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );
    const editButton = screen.getByRole('button', { name: 'Edit Record' });
    expect(editButton).toHaveClass('ui-button', 'ui-button--primary');
    fireEvent.click(editButton);
    expect(mockNavigate).toHaveBeenCalledWith('edit-oil-change', mockVehicleId, mockRecordId);
  });

  test('navigates back to vehicle detail', () => {
    render(
      <ViewMaintenanceRecord
        vehicleId={mockVehicleId}
        oilChangeId={mockRecordId}
        onNavigate={mockNavigate}
      />,
    );
    const headerBack = screen.getByRole('button', { name: '← Back' });
    const footerBack = screen.getByRole('button', { name: 'Back' });
    expect(headerBack).toHaveClass('ui-button', 'ui-button--ghost', 'back-btn');
    expect(footerBack).toHaveClass('ui-button', 'ui-button--secondary');
    fireEvent.click(footerBack);
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', mockVehicleId);
  });
});
