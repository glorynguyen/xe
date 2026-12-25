import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TCODashboard from './TCODashboard';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useParts } from '../hooks/useParts';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { Vehicle, MaintenanceRecord, FuelRecord, Part, VehicleDocument } from '../types';

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
  useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useFuelRecords', () => ({
  useFuelRecords: vi.fn(),
}));

vi.mock('../hooks/useParts', () => ({
  useParts: vi.fn(),
}));

vi.mock('../hooks/useVehicleDocuments', () => ({
  useVehicleDocuments: vi.fn(),
}));

vi.mock('../hooks/useCurrency', () => ({
  useCurrency: vi.fn(),
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('TCODashboard Page', () => {
  const mockNavigate = vi.fn();
  const mockUpdateVehicle = vi.fn();

  const mockVehicles: Vehicle[] = [
    {
      id: 'v1',
      userId: 'u1',
      nickname: 'Honda Civic',
      model: 'Civic LX',
      year: 2020,
      currentOdometer: 50000,
      purchasePrice: 20000,
      purchaseOdometer: 10000,
      purchaseDate: new Date('2022-01-01'),
      estimatedResaleValue: 15000,
      createdAt: new Date('2022-01-01'),
      updatedAt: new Date('2022-01-01'),
    },
    {
      id: 'v2',
      userId: 'u1',
      nickname: 'Toyota RAV4',
      model: 'RAV4 XLE',
      year: 2022,
      currentOdometer: 30000,
      purchasePrice: 30000,
      estimatedResaleValue: 25000,
      createdAt: new Date('2022-01-01'),
      updatedAt: new Date('2022-01-01'),
    },
  ];

  const mockRecords: MaintenanceRecord[] = [
    {
      id: 'r1',
      vehicleId: 'v1',
      userId: 'u1',
      reminderTypeId: 'oil-change',
      date: new Date('2024-05-01'),
      odometer: 40000,
      cost: 100,
      createdAt: new Date(),
    },
  ];

  const mockFuelRecords: FuelRecord[] = [
    {
      id: 'f1',
      vehicleId: 'v1',
      userId: 'u1',
      date: new Date('2024-05-10'),
      odometer: 40500,
      liters: 40,
      totalCost: 60,
      fullTank: true,
      createdAt: new Date(),
    },
  ];

  const mockParts: Part[] = [
    {
      id: 'p1',
      userId: 'u1',
      vehicleId: 'v1',
      name: 'Air Filter',
      quantity: 2,
      cost: 20,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const mockDocs: VehicleDocument[] = [
    {
      id: 'd1',
      userId: 'u1',
      vehicleId: 'v1',
      type: 'insurance',
      title: 'Auto Insurance',
      expiryDate: new Date('2025-12-31'),
      cost: 500,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(useVehicles).mockReturnValue({
      vehicles: mockVehicles,
      loading: false,
      addVehicle: vi.fn(),
      updateVehicle: mockUpdateVehicle,
      deleteVehicle: vi.fn(),
    });

    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: mockRecords,
      loading: false,
      addMaintenanceRecord: vi.fn(),
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    });

    vi.mocked(useFuelRecords).mockReturnValue({
      fuelRecords: mockFuelRecords,
      loading: false,
      addFuelRecord: vi.fn(),
      deleteFuelRecord: vi.fn(),
    });

    vi.mocked(useParts).mockReturnValue({
      parts: mockParts,
      loading: false,
      addPart: vi.fn(),
      updatePart: vi.fn(),
      adjustPartQuantity: vi.fn(),
      deletePart: vi.fn(),
    });

    vi.mocked(useVehicleDocuments).mockReturnValue({
      documents: mockDocs,
      loading: false,
      addDocument: vi.fn(),
      updateDocument: vi.fn(),
      deleteDocument: vi.fn(),
    });

    vi.mocked(useCurrency).mockReturnValue({
      currency: 'USD',
      setCurrency: vi.fn(),
    });
  });

  test('renders loading spinner when data is loading', () => {
    vi.mocked(useVehicles).mockReturnValue({
      vehicles: [],
      loading: true,
      addVehicle: vi.fn(),
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    });

    render(<TCODashboard onNavigate={mockNavigate} />);
    expect(screen.getByText(/Calculating Total Cost of Ownership/i)).toBeInTheDocument();
  });

  test('renders dashboard header and financial KPI cards', () => {
    render(<TCODashboard onNavigate={mockNavigate} />);

    expect(screen.getAllByText('Total Cost of Ownership').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /← Back/i })).toHaveClass('ui-button', 'ui-button--ghost', 'back-btn');
    expect(screen.getByRole('button', { name: /Export TCO Report/i })).toHaveClass('ui-button', 'ui-button--secondary', 'btn-icon');
    expect(screen.getByText('Net Cost of Ownership')).toBeInTheDocument();
    expect(screen.getByText('Operational Cost / km')).toBeInTheDocument();
    expect(screen.getByText('Average Monthly Cost')).toBeInTheDocument();
  });

  test('handles vehicle filtering correctly', () => {
    render(<TCODashboard onNavigate={mockNavigate} />);

    const dropdown = screen.getByLabelText(/Select Vehicle:/i) as HTMLSelectElement;
    expect(dropdown).toBeInTheDocument();

    fireEvent.change(dropdown, { target: { value: 'v1' } });
    expect(dropdown.value).toBe('v1');
  });

  test('syncs selected vehicle when initialVehicleId prop changes', () => {
    const { rerender } = render(<TCODashboard onNavigate={mockNavigate} initialVehicleId="v1" />);

    const dropdown = screen.getByLabelText(/Select Vehicle:/i) as HTMLSelectElement;
    expect(dropdown.value).toBe('v1');

    fireEvent.change(dropdown, { target: { value: 'all' } });
    expect(dropdown.value).toBe('all');

    rerender(<TCODashboard onNavigate={mockNavigate} initialVehicleId="v2" />);
    expect(dropdown.value).toBe('v2');

    rerender(<TCODashboard onNavigate={mockNavigate} initialVehicleId={undefined} />);
    expect(dropdown.value).toBe('v2');
  });

  test('opens and saves valuation settings modal', async () => {
    mockUpdateVehicle.mockResolvedValue(undefined);

    render(<TCODashboard onNavigate={mockNavigate} initialVehicleId="v1" />);

    const configBtn = screen.getByRole('button', { name: /Valuation Settings/i });
    expect(configBtn).toHaveClass('ui-button', 'ui-button--ghost', 'config-btn');
    fireEvent.click(configBtn);

    expect(screen.getByText('Vehicle Valuation & Financing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Close valuation settings/i })).toHaveClass('ui-button', 'ui-button--ghost', 'modal-close');
    expect(screen.getByRole('button', { name: /Save Financial Settings/i })).toHaveClass('ui-button', 'ui-button--primary', 'btn-primary');

    const priceInput = screen.getByLabelText(/Purchase Price/i) as HTMLInputElement;
    const purchaseDateInput = screen.getByLabelText('Purchase Date') as HTMLInputElement;
    const purchaseOdometerInput = screen.getByLabelText(/Purchase Odometer/i) as HTMLInputElement;
    const resaleInput = screen.getByLabelText(/Current Est. Resale Value/i) as HTMLInputElement;
    const loanPaymentInput = screen.getByLabelText(/Monthly Financing \/ Loan/i) as HTMLInputElement;
    const loanTermInput = screen.getByLabelText('Loan Term (months)') as HTMLInputElement;

    expect(priceInput).toHaveAttribute('id', 'purchasePrice');
    expect(purchaseDateInput).toHaveAttribute('type', 'date');
    expect(purchaseOdometerInput).toHaveAttribute('type', 'number');
    expect(resaleInput).toHaveAttribute('type', 'number');
    expect(loanPaymentInput).toHaveAttribute('type', 'number');
    expect(loanTermInput).toHaveAttribute('type', 'number');

    [priceInput, purchaseDateInput, purchaseOdometerInput, resaleInput, loanPaymentInput, loanTermInput].forEach((input) => {
      expect(input.parentElement).toHaveClass('ui-form-field', 'form-group');
    });

    fireEvent.change(priceInput, { target: { value: '22000' } });
    fireEvent.change(purchaseDateInput, { target: { value: '2022-02-03' } });
    fireEvent.change(purchaseOdometerInput, { target: { value: '12000' } });
    fireEvent.change(resaleInput, { target: { value: '16000' } });
    fireEvent.change(loanPaymentInput, { target: { value: '250' } });
    fireEvent.change(loanTermInput, { target: { value: '48' } });

    const saveBtn = screen.getByRole('button', { name: /Save Financial Settings/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockUpdateVehicle).toHaveBeenCalledWith(
        'v1',
        expect.objectContaining({
          purchasePrice: 22000,
          purchaseDate: new Date(2022, 1, 3),
          purchaseOdometer: 12000,
          estimatedResaleValue: 16000,
          monthlyLoanPayment: 250,
          loanTermMonths: 48,
        }),
      );
    });
  });

  test('navigates back to dashboard when clicking back button', () => {
    render(<TCODashboard onNavigate={mockNavigate} />);

    const backBtn = screen.getByRole('button', { name: /← Back/i });
    fireEvent.click(backBtn);

    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });
});
