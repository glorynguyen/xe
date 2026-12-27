import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import AdminUserDetail from './AdminUserDetail';
import { useAuth } from '../contexts/AuthContext';
import { adminService } from '../services/adminService';

vi.mock('../contexts/AuthContext');
vi.mock('../services/adminService');

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('AdminUserDetail', () => {
  const mockOnNavigate = vi.fn();

  const detail = {
    user: {
      uid: 'u1',
      displayName: 'User One',
      email: 'u1@test.com',
      photoURL: null,
      role: 'user',
      currency: 'USD',
      createdAt: new Date('2024-01-01'),
      lastActiveAt: new Date('2024-06-01'),
      notificationsEnabled: true,
    },
    vehicles: [{ id: 'veh1', nickname: 'Civic', model: 'Honda', year: 2020, userId: 'u1' }],
    records: [
      {
        id: 'rec1',
        vehicleId: 'veh1',
        reminderTypeId: 'oil-change',
        odometer: 15000,
        date: new Date('2024-06-01'),
        cost: 50,
        currency: 'USD',
        serviceProviderName: 'Honda Service',
      },
    ],
    reminderTypes: [{ id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false }],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (adminService.getUserDetail as any).mockResolvedValue(detail);
  });

  test('shows access denied for non-admin users', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'user' },
      profileStatus: 'ready',
    });
    render(<AdminUserDetail userId="u1" onNavigate={mockOnNavigate} />);

    expect(screen.getByText('Access Denied')).toBeInTheDocument();
    const backButton = screen.getByRole('button', { name: 'Back to Dashboard' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--primary');
    fireEvent.click(backButton);
    expect(mockOnNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('renders the user, vehicles and records', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
    render(<AdminUserDetail userId="u1" onNavigate={mockOnNavigate} />);

    await waitFor(() => expect(screen.getByText('User One')).toBeInTheDocument());

    expect(screen.getByText('u1@test.com')).toBeInTheDocument();
    expect(screen.getByText('Civic')).toBeInTheDocument();
    expect(screen.getByText(/Oil Change/)).toBeInTheDocument();
    expect(screen.getByText('Honda Service')).toBeInTheDocument();
  });

  test('back button returns to the admin dashboard', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
    render(<AdminUserDetail userId="u1" onNavigate={mockOnNavigate} />);

    await waitFor(() => expect(screen.getByText('User One')).toBeInTheDocument());
    fireEvent.click(screen.getByText('← Back'));
    expect(mockOnNavigate).toHaveBeenCalledWith('admin-dashboard');
  });

  test('does not expose admin maintenance-record deletion controls', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' }, profile: { role: 'admin' }, profileStatus: 'ready',
    });
    render(<AdminUserDetail userId="u1" onNavigate={mockOnNavigate} />);
    await waitFor(() => expect(screen.getByText('Civic')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Delete record/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Admin deletion of vehicles and maintenance records is temporarily disabled/)).toBeInTheDocument();
  });

  

    test('does not expose vehicle deletion controls', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' }, profile: { role: 'admin' }, profileStatus: 'ready',
    });
    render(<AdminUserDetail userId="u1" onNavigate={mockOnNavigate} />);
    await waitFor(() => expect(screen.getByText('Civic')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Delete vehicle' })).not.toBeInTheDocument();
  });

  

  

  });
    render(<AdminUserDetail userId="u1" onNavigate={mockOnNavigate} />);
    await waitFor(() => expect(screen.getByText(/Oil Change/)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Delete record Oil Change/ }));
    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(cancelButton).toHaveClass('ui-button', 'ui-button--secondary');
    fireEvent.click(cancelButton);

    expect(adminService.deleteMaintenanceRecord).not.toHaveBeenCalled();
    expect(screen.getByText('Honda Service')).toBeInTheDocument();
  });
});
