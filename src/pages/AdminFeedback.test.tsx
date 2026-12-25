import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import AdminFeedback from './AdminFeedback';
import { useAuth } from '../contexts/AuthContext';
import { adminService } from '../services/adminService';

vi.mock('../contexts/AuthContext');
vi.mock('../services/adminService');

describe('AdminFeedback', () => {
  const onNavigate = vi.fn();
  const mockFeedback = [
    {
      id: 'feedback-1',
      userId: 'user-1',
      title: 'Please add export',
      description: 'I need a CSV export for maintenance records.',
      email: 'driver@example.com',
      timestamp: new Date('2025-01-10T10:00:00Z'),
    },
    {
      id: 'feedback-2',
      userId: 'anonymous',
      title: 'Dark mode issue',
      description: 'The contrast is too low in one view.',
      email: null,
      timestamp: new Date('2025-01-09T10:00:00Z'),
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    (adminService.getAllFeedback as any).mockResolvedValue(mockFeedback);
    (adminService.sendFeedbackReply as any).mockResolvedValue({ accepted: true, historySaved: true });
    (adminService.sendTestEmail as any).mockResolvedValue({ accepted: true, historySaved: true });
  });

  const mockAdmin = () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'admin-1', email: 'admin@example.com' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
  };

  test('shows access denied for non-admin users', () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'user' },
      profileStatus: 'ready',
    });
    render(<AdminFeedback onNavigate={onNavigate} />);
    expect(screen.getByText('Access Denied')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Back to Dashboard'));
    expect(onNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('lists feedback, searches it, and opens the selected submission', async () => {
    mockAdmin();
    render(<AdminFeedback onNavigate={onNavigate} />);
    await waitFor(() => expect(screen.getByText('Please add export')).toBeInTheDocument());
    expect(screen.getByText('Dark mode issue')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search feedback...'), {
      target: { value: 'export' },
    });
    expect(screen.getByText('Please add export')).toBeInTheDocument();
    expect(screen.queryByText('Dark mode issue')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View details for Please add export' }));
    expect(screen.getByText('Feedback submission')).toBeInTheDocument();
    expect(screen.getAllByText('I need a CSV export for maintenance records.')).toHaveLength(2);
    expect(screen.getAllByText('driver@example.com')).toHaveLength(2);
  });

  test('sends a test email to the signed-in admin account', async () => {
    mockAdmin();
    render(<AdminFeedback onNavigate={onNavigate} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Feedback inbox' })).toBeInTheDocument());
    expect(screen.getByText(/admin@example.com/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send test email' }));

    await waitFor(() => expect(adminService.sendTestEmail).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('status')).toHaveTextContent('admin@example.com');
  });

  test('queues an email reply to the feedback submitter', async () => {
    mockAdmin();
    render(<AdminFeedback onNavigate={onNavigate} />);
    await waitFor(() => expect(screen.getByText('Please add export')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'View details for Please add export' }));

    fireEvent.change(screen.getByLabelText(/^Subject/), { target: { value: 'Re: Export request' } });
    fireEvent.change(screen.getByLabelText(/^Message/, { selector: 'textarea' }), { target: { value: 'Thanks for the suggestion.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));

    await waitFor(() =>
      expect(adminService.sendFeedbackReply).toHaveBeenCalledWith(
        'feedback-1',
        'Re: Export request',
        'Thanks for the suggestion.',
      ),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Resend accepted the email request');
  });

  test('does not offer an email reply when the sender did not provide an address', async () => {
    mockAdmin();
    render(<AdminFeedback onNavigate={onNavigate} />);
    await waitFor(() => expect(screen.getByText('Dark mode issue')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'View details for Dark mode issue' }));
    expect(screen.getByText(/no email address/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send email' })).not.toBeInTheDocument();
  });

  test('uses shared buttons for feedback navigation', async () => {
    mockAdmin();
    render(<AdminFeedback onNavigate={onNavigate} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Feedback' })).toBeInTheDocument());

    const backButton = screen.getByRole('button', { name: '← Back' });
    const emailHistoryButton = screen.getByRole('button', { name: 'Email history' });
    expect(backButton).toHaveClass('ui-button');
    expect(emailHistoryButton).toHaveClass('ui-button');

    fireEvent.click(backButton);
    expect(onNavigate).toHaveBeenCalledWith('admin-dashboard');

    fireEvent.click(emailHistoryButton);
    expect(onNavigate).toHaveBeenCalledWith('admin-email-history');
  });

  test('uses shared buttons and preserves pagination behavior', async () => {
    mockAdmin();
    (adminService.getAllFeedback as any).mockResolvedValue(
      Array.from({ length: 11 }, (_, index) => ({
        ...mockFeedback[0],
        id: `feedback-${index + 1}`,
        title: `Feedback ${index + 1}`,
      })),
    );

    render(<AdminFeedback onNavigate={onNavigate} />);
    await waitFor(() => expect(screen.getByText('Feedback 1')).toBeInTheDocument());

    const previousButton = screen.getByRole('button', { name: 'Previous' });
    const nextButton = screen.getByRole('button', { name: 'Next' });
    expect(previousButton).toHaveClass('ui-button');
    expect(nextButton).toHaveClass('ui-button');
    expect(previousButton).toBeDisabled();
    expect(nextButton).toBeEnabled();

    fireEvent.click(nextButton);
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(nextButton).toBeDisabled();
    expect(previousButton).toBeEnabled();
  });
});
