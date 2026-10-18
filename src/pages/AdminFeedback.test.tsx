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
  });

  test('shows access denied for non-admin users', async () => {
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
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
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

  test('returns to admin dashboard from the back button', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
    render(<AdminFeedback onNavigate={onNavigate} />);

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Feedback' })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText('← Back'));
    expect(onNavigate).toHaveBeenCalledWith('admin-dashboard');
  });
});
