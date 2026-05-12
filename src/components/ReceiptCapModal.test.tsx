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
        expect(screen.getByText(/50 photos per vehicle/)).toBeInTheDocument();
    });

    test('renders total-cap correctly', () => {
        render(<ReceiptCapModal reason="total-cap" onClose={mockOnClose} />);
        expect(screen.getByText(/200 MB total storage/)).toBeInTheDocument();
    });

    test('submits waitlist form', () => {
        render(<ReceiptCapModal reason="vehicle-cap" onClose={mockOnClose} />);
        
        const input = screen.getByPlaceholderText('your@email.com');
        fireEvent.change(input, { target: { value: 'new@example.com' } });
        
        fireEvent.submit(screen.getByRole('button', { name: 'Join waitlist' }));
        
        expect(screen.getByText(/You're on the list!/)).toBeInTheDocument();
        expect(screen.getByText(/new@example.com/)).toBeInTheDocument();
        
        const waitlist = JSON.parse(localStorage.getItem('receipt_waitlist') || '[]');
        expect(waitlist).toContain('new@example.com');
    });

    test('closes when Close is clicked', () => {
        render(<ReceiptCapModal reason="vehicle-cap" onClose={mockOnClose} />);
        fireEvent.click(screen.getByText('Close'));
        expect(mockOnClose).toHaveBeenCalled();
    });

    test('closes when backdrop is clicked', () => {
        render(<ReceiptCapModal reason="vehicle-cap" onClose={mockOnClose} />);
        // eslint-disable-next-line testing-library/no-node-access
        const backdrop = document.querySelector('.modal-backdrop');
        if (backdrop) {
            fireEvent.click(backdrop);
        }
        expect(mockOnClose).toHaveBeenCalled();
    });
});
