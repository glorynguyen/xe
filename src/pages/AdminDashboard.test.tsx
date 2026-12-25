import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import AdminDashboard from './AdminDashboard';
import { useAuth } from '../contexts/AuthContext';
import { adminService } from '../services/adminService';

vi.mock('../contexts/AuthContext');
vi.mock('../services/adminService');

describe('AdminDashboard', () => {
  const mockOnNavigate = vi.fn();
  const mockUsers = [
    {
      uid: '1',
      displayName: 'Admin User',
      email: 'admin@example.com',
      role: 'admin',
      lastActiveAt: new Date(),
      createdAt: new Date(),
      vehicleCount: 5,
      maintenanceRecordCount: 10,
    },
    {
      uid: '2',
      displayName: 'Normal User',
      email: 'user@example.com',
      role: 'user',
      lastActiveAt: new Date(),
      createdAt: new Date(),
      vehicleCount: 2,
      maintenanceRecordCount: 3,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    (adminService.getAllUsers as any).mockResolvedValue(mockUsers);
    (adminService.getGrowthMetrics as any).mockReturnValue({ totalUsers: 2, activeUsers30d: 1 });
  });

  test('shows access denied for non-admin users', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'user' },
      profileStatus: 'ready',
    });
    render(<AdminDashboard onNavigate={mockOnNavigate} />);

    expect(screen.getByRole('heading', { name: 'You do not have permission to view this page.' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Back to Dashboard'));
    expect(mockOnNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('shows a spinner and does not deny access while the profile is loading', () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: null,
      profileStatus: 'loading',
    });
    render(<AdminDashboard onNavigate={mockOnNavigate} />);

    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(screen.queryByText('You do not have permission to view this page.')).not.toBeInTheDocument();
    expect(adminService.getAllUsers).not.toHaveBeenCalled();
  });

  test('shows a profile error instead of denying access when the profile fails to load', () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: null,
      profileStatus: 'error',
    });
    render(<AdminDashboard onNavigate={mockOnNavigate} />);

    expect(screen.getByText('Could not load your profile')).toBeInTheDocument();
    expect(screen.queryByText('You do not have permission to view this page.')).not.toBeInTheDocument();
    expect(adminService.getAllUsers).not.toHaveBeenCalled();
  });

  test('loads admin data once the profile resolves to admin', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: null,
      profileStatus: 'loading',
    });
    const { rerender } = render(<AdminDashboard onNavigate={mockOnNavigate} />);

    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
    rerender(<AdminDashboard onNavigate={mockOnNavigate} />);

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument();
    });
    expect(adminService.getAllUsers).toHaveBeenCalledTimes(1);
  });

  test('renders admin dashboard for admin user', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
    render(<AdminDashboard onNavigate={mockOnNavigate} />);

    await waitFor(() => {
      expect(screen.getByText('User Management')).toBeInTheDocument();
    });

    expect(screen.getByText('Admin User')).toBeInTheDocument();
    expect(screen.getByText('Normal User')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '← Back' })).toHaveClass('ui-button');
    expect(screen.getByRole('button', { name: 'View feedback' })).toHaveClass('ui-button');
    expect(screen.getByRole('button', { name: 'Email History' })).toHaveClass('ui-button');
    expect(screen.getByRole('button', { name: 'Error reports' })).toHaveClass('ui-button');
  });

  test('filters users by search query', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
    render(<AdminDashboard onNavigate={mockOnNavigate} />);

    await waitFor(() => {
      expect(screen.getByPlaceholderText('Search by name or email...')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText('Search by name or email...');
    fireEvent.change(searchInput, { target: { value: 'Admin' } });

    expect(screen.getByText('Admin User')).toBeInTheDocument();
    expect(screen.queryByText('Normal User')).not.toBeInTheDocument();
  });

  test('sorts users by vehicle count', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'me' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
    render(<AdminDashboard onNavigate={mockOnNavigate} />);

    await waitFor(() => {
      expect(screen.getByText('Vehicles')).toBeInTheDocument();
    });

    const sortButton = screen.getByRole('button', { name: /Vehicles/ });
    expect(sortButton).toHaveClass('ui-button', 'ui-button--ghost', 'admin-sort-button');
    expect(sortButton.closest('th')).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(sortButton);
    expect(sortButton.closest('th')).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(sortButton);
    expect(sortButton.closest('th')).toHaveAttribute('aria-sort', 'ascending');

    const rows = screen.getAllByRole('row');
    expect(rows[1].textContent).toBeDefined();
    expect(rows[2].textContent).toBeDefined();
    // Verify that both users are present in the table rows
    const textContent = rows.slice(1).map((r) => r.textContent);
    expect(textContent.some((t) => t?.includes('Normal User'))).toBe(true);
    expect(textContent.some((t) => t?.includes('Admin User'))).toBe(true);
  });
});
