import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import toast from 'react-hot-toast';
import PartsInventory from './PartsInventory';
import { useCurrency } from '../hooks/useCurrency';
import { useParts } from '../hooks/useParts';
import { useVehicles } from '../hooks/useVehicles';
import { Part, Vehicle } from '../types';

vi.mock('../hooks/useCurrency', () => ({
  useCurrency: vi.fn(),
}));

vi.mock('../hooks/useParts', () => ({
  useParts: vi.fn(),
}));

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const vehicles: Vehicle[] = [
  { id: 'v1', userId: 'u1', nickname: 'Civic', createdAt: new Date(), updatedAt: new Date() },
  { id: 'v2', userId: 'u1', nickname: 'RAV4', createdAt: new Date(), updatedAt: new Date() },
];

const parts: Part[] = [
  {
    id: 'p1',
    userId: 'u1',
    vehicleId: 'v1',
    name: 'Oil Filter',
    partNumber: 'OF-22',
    quantity: 4,
    minQuantity: 2,
    purchaseDate: new Date('2026-01-10'),
    cost: 9,
    notes: 'Synthetic filters',
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: 'p2',
    userId: 'u1',
    vehicleId: 'v2',
    name: 'Brake Pads',
    quantity: 1,
    minQuantity: 1,
    cost: 40,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
];

describe('PartsInventory Page', () => {
  const mockNavigate = vi.fn();
  const mockAddPart = vi.fn();
  const mockAdjustPartQuantity = vi.fn();
  const mockDeletePart = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useCurrency).mockReturnValue({ currency: 'USD', setCurrency: vi.fn() });
    vi.mocked(useVehicles).mockReturnValue({
      vehicles,
      loading: false,
      addVehicle: vi.fn(),
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    });
    vi.mocked(useParts).mockReturnValue({
      parts,
      loading: false,
      addPart: mockAddPart,
      updatePart: vi.fn(),
      adjustPartQuantity: mockAdjustPartQuantity,
      deletePart: mockDeletePart,
    });
  });

  test('renders summary and part details', () => {
    render(<PartsInventory onNavigate={mockNavigate} />);

    expect(screen.getByRole('heading', { name: 'Parts Inventory' })).toBeInTheDocument();
    expect(screen.getByLabelText('Parts summary')).toHaveTextContent('2');
    expect(screen.getByLabelText('Parts summary')).toHaveTextContent('5');
    expect(screen.getByLabelText('Parts summary')).toHaveTextContent('1');
    expect(screen.getByLabelText('Parts summary')).toHaveTextContent('$76.00');
    expect(screen.getByText('Oil Filter')).toBeInTheDocument();
    expect(screen.getByText(/Civic .* OF-22/)).toBeInTheDocument();
    expect(screen.getByText('Synthetic filters')).toBeInTheDocument();
  });

  test('filters parts by search, vehicle, and low stock status', () => {
    render(<PartsInventory onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText('Search parts'), { target: { value: 'brake' } });
    expect(screen.getByText('Brake Pads')).toBeInTheDocument();
    expect(screen.queryByText('Oil Filter')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search parts'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Filter parts by vehicle'), { target: { value: 'v1' } });
    expect(screen.getByText('Oil Filter')).toBeInTheDocument();
    expect(screen.queryByText('Brake Pads')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter parts by vehicle'), {
      target: { value: 'all' },
    });
    fireEvent.change(screen.getByLabelText('Filter parts by stock status'), {
      target: { value: 'low' },
    });
    expect(screen.getByText('Brake Pads')).toBeInTheDocument();
    expect(screen.queryByText('Oil Filter')).not.toBeInTheDocument();
  });

  test('submits a validated part', async () => {
    render(<PartsInventory onNavigate={mockNavigate} />);

    // FormField appends a required marker to required labels; match the label text,
    // not the exact full text content including the marker.
    fireEvent.change(screen.getByLabelText(/^Part Name/), { target: { value: 'Air Filter' } });
    fireEvent.change(screen.getByLabelText('Vehicle'), { target: { value: 'v2' } });
    fireEvent.change(screen.getByLabelText('Part Number'), { target: { value: 'AF-100' } });
    fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Low Stock At'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Purchase Date'), { target: { value: '2026-01-20' } });
    fireEvent.change(screen.getByLabelText('Unit Cost'), { target: { value: '12.5' } });
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Cabin and engine set' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Part' }));

    await waitFor(() => {
      expect(mockAddPart).toHaveBeenCalledWith({
        name: 'Air Filter',
        vehicleId: 'v2',
        partNumber: 'AF-100',
        quantity: 3,
        minQuantity: 1,
        purchaseDate: new Date('2026-01-20'),
        cost: 12.5,
        notes: 'Cabin and engine set',
      });
    });
    expect(toast.success).toHaveBeenCalledWith('Part saved to inventory.');
  });

  test('uses and deletes inventory items', () => {
    render(<PartsInventory onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByLabelText('Use one Oil Filter'));
    expect(mockAdjustPartQuantity).toHaveBeenCalledWith('p1', -1);

    fireEvent.click(screen.getByLabelText('Delete Brake Pads'));
    expect(mockDeletePart).toHaveBeenCalledWith('p2');
  });

  test('uses shared Button for back navigation and clearing search', () => {
    render(<PartsInventory onNavigate={mockNavigate} />);

    expect(screen.getByRole('button', { name: 'Back to dashboard' })).toHaveClass(
      'ui-button',
      'ui-button--ghost',
      'back-btn',
    );

    const search = screen.getByLabelText('Search parts');
    fireEvent.change(search, { target: { value: 'oil' } });
    const clearButton = screen.getByRole('button', { name: 'Clear parts search' });
    expect(clearButton).toHaveClass('ui-button', 'ui-button--ghost', 'parts-search-clear');
    fireEvent.click(clearButton);
    expect(search).toHaveValue('');
  });

  test('renders empty state', () => {
    vi.mocked(useParts).mockReturnValue({
      parts: [],
      loading: false,
      addPart: mockAddPart,
      updatePart: vi.fn(),
      adjustPartQuantity: mockAdjustPartQuantity,
      deletePart: mockDeletePart,
    });

    render(<PartsInventory onNavigate={mockNavigate} />);
    expect(screen.getByText('No parts yet')).toBeInTheDocument();
  });
});
