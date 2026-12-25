import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import AdminEmailHistory from './AdminEmailHistory';
import { useAuth } from '../contexts/AuthContext';
import { adminService } from '../services/adminService';

vi.mock('../contexts/AuthContext');
vi.mock('../services/adminService', () => ({
  adminService: {
    getAllEmailHistory: vi.fn(),
    getEmailStatuses: vi.fn(),
  },
}));

const makeRecord = (index: number) => ({
  id: `email-${index}`,
  feedbackId: null,
  resendId: `resend-${index}`,
  recipient: `user-${index}@example.com`,
  subject: `Subject ${index}`,
  message: `Message ${index}`,
  feedbackTitle: `Feedback ${index}`,
  adminEmail: 'admin@example.com',
  adminUid: 'admin-1',
  mode: 'feedback' as const,
  sentAt: new Date('2026-12-25T08:00:00Z'),
  status: 'sent' as const,
});

describe('AdminEmailHistory', () => {
  const onNavigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (adminService.getAllEmailHistory as ReturnType<typeof vi.fn>).mockResolvedValue(
      Array.from({ length: 21 }, (_, index) => makeRecord(index + 1)),
    );
    (adminService.getEmailStatuses as ReturnType<typeof vi.fn>).mockResolvedValue({});
  });

  test('does not load history while the profile is loading', () => {
    (useAuth as any).mockReturnValue({
      profile: null,
      profileStatus: 'loading',
    });

    render(<AdminEmailHistory onNavigate={onNavigate} />);

    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(adminService.getAllEmailHistory).not.toHaveBeenCalled();
  });

  test('shows an access-denied action for non-admin users', () => {
    (useAuth as ReturnType<typeof vi.fn>).mockReturnValue({
      profile: { role: 'user' },
      profileStatus: 'ready',
    });

    render(<AdminEmailHistory onNavigate={onNavigate} />);

    const backButton = screen.getByRole('button', { name: 'Back to Admin' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--primary', 'primary-button');
    fireEvent.click(backButton);
    expect(onNavigate).toHaveBeenCalledWith('admin-dashboard');
    expect(adminService.getAllEmailHistory).not.toHaveBeenCalled();
  });

  test('loads records and preserves refresh and pagination actions', async () => {
    (useAuth as ReturnType<typeof vi.fn>).mockReturnValue({
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });

    render(<AdminEmailHistory onNavigate={onNavigate} />);

    expect(await screen.findByRole('heading', { name: 'Subject 1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Email History' })).toBeInTheDocument();

    const backButton = screen.getByRole('button', { name: '← Back' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--ghost', 'back-button');
    fireEvent.click(backButton);
    expect(onNavigate).toHaveBeenCalledWith('admin-dashboard');

    const refreshButton = screen.getByRole('button', { name: 'Refresh' });
    expect(refreshButton).toHaveClass('ui-button', 'ui-button--secondary', 'admin-feedback-link');
    fireEvent.click(refreshButton);
    await waitFor(() => expect(adminService.getAllEmailHistory).toHaveBeenCalledTimes(2));

    const previousButton = screen.getByRole('button', { name: 'Previous' });
    const nextButton = screen.getByRole('button', { name: 'Next' });
    expect(previousButton).toHaveClass('ui-button', 'ui-button--secondary', 'pagination-button');
    expect(nextButton).toHaveClass('ui-button', 'ui-button--secondary', 'pagination-button');
    expect(previousButton).toBeDisabled();

    fireEvent.click(nextButton);
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Subject 21' })).toBeInTheDocument();
    expect(nextButton).toBeDisabled();

    fireEvent.click(previousButton);
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Subject 1' })).toBeInTheDocument();
  });
});
