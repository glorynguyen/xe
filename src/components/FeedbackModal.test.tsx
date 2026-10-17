import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import FeedbackModal from './FeedbackModal';
import { useAuth } from '../contexts/AuthContext';
import { addDoc } from 'firebase/firestore';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    addDoc: vi.fn(),
    collection: vi.fn(),
  };
});

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('FeedbackModal', () => {
  const mockOnClose = vi.fn();
  const mockUser = { uid: 'u1', email: 'test@example.com' };

  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as any).mockReturnValue({ user: mockUser });
  });

  test('renders correctly', () => {
    render(<FeedbackModal onClose={mockOnClose} />);
    expect(screen.getByText('Share Your Feedback')).toBeInTheDocument();
    expect(screen.getByLabelText(/Title/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Description/)).toBeInTheDocument();
  });

  test('submits feedback successfully', async () => {
    (addDoc as any).mockResolvedValueOnce({});

    render(<FeedbackModal onClose={mockOnClose} />);

    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Test Title' } });
    fireEvent.change(screen.getByLabelText(/Description/), {
      target: { value: 'Test Description' },
    });

    fireEvent.submit(screen.getByRole('button', { name: 'Submit Feedback' }));

    await waitFor(() => expect(addDoc).toHaveBeenCalled());
    expect((addDoc as any).mock.calls[0][1]).toMatchObject({
      userId: 'u1',
      title: 'Test Title',
      description: 'Test Description',
      email: 'test@example.com',
    });
    expect((addDoc as any).mock.calls[0][1].timestamp).toBeDefined();
    expect(toast.success).toHaveBeenCalledWith('Thank you for your feedback! 🚀');
    expect(mockOnClose).toHaveBeenCalled();
  });

  test('handles submission error', async () => {
    (addDoc as any).mockRejectedValueOnce(new Error('Submit failed'));

    render(<FeedbackModal onClose={mockOnClose} />);

    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Test Title' } });
    fireEvent.change(screen.getByLabelText(/Description/), {
      target: { value: 'Test Description' },
    });

    fireEvent.submit(screen.getByRole('button', { name: 'Submit Feedback' }));

    await waitFor(() =>
      expect(screen.getByText('Failed to submit feedback. Please try again.')).toBeInTheDocument(),
    );
    expect(toast.error).toHaveBeenCalledWith('Failed to submit feedback');
  });

  test('validates required fields', async () => {
    render(<FeedbackModal onClose={mockOnClose} />);

    fireEvent.submit(screen.getByRole('button', { name: 'Submit Feedback' }));

    expect(screen.getByText('Please fill in title and description')).toBeInTheDocument();
    expect(addDoc).not.toHaveBeenCalled();
  });

  test('does not try to submit feedback in local mode', () => {
    (useAuth as any).mockReturnValue({ user: null });
    render(<FeedbackModal onClose={mockOnClose} />);

    fireEvent.submit(screen.getByRole('button', { name: 'Submit Feedback' }));

    expect(screen.getByText('Please sign in to submit feedback.')).toBeInTheDocument();
    expect(addDoc).not.toHaveBeenCalled();
  });

  test('closes when Cancel is clicked', () => {
    render(<FeedbackModal onClose={mockOnClose} />);
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockOnClose).toHaveBeenCalled();
  });
});
