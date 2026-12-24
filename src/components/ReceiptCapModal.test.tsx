import { render, screen, fireEvent } from '@testing-library/react';
import ReceiptCapModal from './ReceiptCapModal';
import { useAuth } from '../contexts/AuthContext';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

describe('ReceiptCapModal', () => {
  const mockOnClose = vi.fn();
  const mockUser = { uid: 'u1', email: 'test@example.com' };

  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as any).mockReturnValue({ user: mockUser });
    localStorage.clear();
  });

  test('renders vehicle-cap correctly', () => {
    render(<ReceiptCapModal reason="vehicle-cap" onClose={mockOnClose} />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/50 photos per vehicle/)).toBeInTheDocument();
  });

  test('renders total-cap correctly', () => {
    render(<ReceiptCapModal reason="total-cap" onClose={mockOnClose} />);
    expect(screen.getByText(/200 MB total storage/)).toBeInTheDocument();
  });

  test('submits waitlist form', () => {
    render(<ReceiptCapModal reason="vehicle-cap" onClose={mockOnClose} />);

    const input = screen.getByLabelText(/^Email address/);
    fireEvent.change(input, { target: { value: 'new@example.com' } });
    fireEvent.submit(input.closest('form')!);

    expect(screen.getByRole('status')).toHaveTextContent(/You're on the list!/);
    expect(screen.getByText(/new@example.com/)).toBeInTheDocument();

    const waitlist = JSON.parse(localStorage.getItem('receipt_waitlist') || '[]');
    expect(waitlist).toContain('new@example.com');
  });

  test('closes when Close is clicked', () => {
    render(<ReceiptCapModal reason="vehicle-cap" onClose={mockOnClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnClose).toHaveBeenCalled();
  });

  test('closes when backdrop is clicked', () => {
    render(<ReceiptCapModal reason="vehicle-cap" onClose={mockOnClose} />);
    const backdrop = document.querySelector('.ui-modal-backdrop');
    expect(backdrop).toBeInTheDocument();
    fireEvent.mouseDown(backdrop!);
    expect(mockOnClose).toHaveBeenCalled();
  });
});
