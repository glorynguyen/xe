import { render, screen, fireEvent } from '@testing-library/react';
import BottomNav from './BottomNav';
import { useAuth } from '../contexts/AuthContext';
import { describe, test, expect, vi, beforeEach } from 'vitest';

// Mock useAuth
vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../hooks/useTheme', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));

vi.mock('../hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'USD', setCurrency: vi.fn() }),
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

vi.mock('./LogSheet', () => ({
  default: ({
    onClose,
    onNavigate,
    contextVehicleId,
  }: {
    onClose: () => void;
    onNavigate: (page: string, vehicleId?: string) => void;
    contextVehicleId?: string | null;
  }) => (
    <div data-testid="log-sheet-mock" data-context-vehicle={contextVehicleId ?? ''}>
      <button onClick={onClose}>Close sheet</button>
      <button onClick={() => onNavigate('fuel-tracker', 'v1')}>Log fuel</button>
    </div>
  ),
}));

describe('BottomNav', () => {
  const mockNavigate = vi.fn();
  const mockFeedback = vi.fn();
  const mockSignOut = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as any).mockReturnValue({ user: null });
  });

  test('renders correctly', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    expect(screen.getByTestId('nav-today-btn')).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-btn')).toHaveAccessibleName('Garage');
    expect(screen.getByTestId('nav-log-btn')).toBeInTheDocument();
    expect(screen.getByTestId('nav-analytics-btn')).toHaveAccessibleName('Insights');
    expect(screen.getByTestId('settings-button')).toBeInTheDocument();
    expect(screen.queryByTestId('add-vehicle-btn')).not.toBeInTheDocument();
  });

  test('calls onNavigate when nav items are clicked', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('nav-today-btn'));
    expect(mockNavigate).toHaveBeenCalledWith('today');

    fireEvent.click(screen.getByTestId('dashboard-btn'));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('opens the log sheet with the current vehicle and closes it', () => {
    render(
      <BottomNav
        currentPage="vehicle-detail"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
        contextVehicleId="v9"
      />,
    );

    expect(screen.queryByTestId('log-sheet-mock')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nav-log-btn'));
    expect(screen.getByTestId('log-sheet-mock')).toHaveAttribute('data-context-vehicle', 'v9');

    fireEvent.click(screen.getByText('Close sheet'));
    expect(screen.queryByTestId('log-sheet-mock')).not.toBeInTheDocument();
  });

  test('forwards navigation from the log sheet with the chosen vehicle', () => {
    render(
      <BottomNav
        currentPage="today"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('nav-log-btn'));
    fireEvent.click(screen.getByText('Log fuel'));
    expect(mockNavigate).toHaveBeenCalledWith('fuel-tracker', 'v1');
  });

  test('exposes display preferences in the more menu', () => {
    render(
      <BottomNav
        currentPage="today"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByLabelText('Currency')).toHaveValue('USD');
  });

  test('highlights the active primary tab', () => {
    const { rerender } = render(
      <BottomNav
        currentPage="today"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );
    expect(screen.getByTestId('nav-today-btn')).toHaveClass('active');
    expect(screen.getByTestId('nav-today-btn')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('dashboard-btn')).not.toHaveClass('active');

    rerender(
      <BottomNav
        currentPage="vehicle-detail"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );
    expect(screen.getByTestId('dashboard-btn')).toHaveClass('active');
    expect(screen.getByTestId('nav-today-btn')).not.toHaveClass('active');

    rerender(
      <BottomNav
        currentPage="tco-dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );
    expect(screen.getByTestId('nav-analytics-btn')).toHaveClass('active');
  });

  test('toggles more menu', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    expect(screen.getByTestId('settings-button')).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(screen.getByTestId('settings-button'));
    expect(screen.getByRole('dialog', { name: 'More Options' })).toBeInTheDocument();
    expect(screen.getByText('More Options')).toBeInTheDocument();
    expect(screen.getByTestId('settings-button')).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByLabelText('Close menu'));
    expect(screen.queryByText('More Options')).not.toBeInTheDocument();
    expect(screen.getByTestId('settings-button')).toHaveAttribute('aria-expanded', 'false');
  });

  test('closes more menu with Escape and restores focus to the trigger', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    const trigger = screen.getByTestId('settings-button');
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'More Options' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  test('calls onFeedback from more menu', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    fireEvent.click(screen.getByText('Send Feedback'));

    expect(mockFeedback).toHaveBeenCalled();
    expect(screen.queryByText('More Options')).not.toBeInTheDocument();
  });

  test('shows sign out button when user is logged in', () => {
    (useAuth as any).mockReturnValue({ user: { uid: '123' } });

    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    expect(screen.getByText('Sign Out')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Sign Out'));
    expect(mockSignOut).toHaveBeenCalled();
  });

  test('closes more menu when backdrop is clicked', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    expect(screen.getByText('More Options')).toBeInTheDocument();

    const backdrop = document.querySelector('.ui-modal-backdrop');
    expect(backdrop).toBeInTheDocument();
    fireEvent.mouseDown(backdrop!);
    expect(screen.queryByRole('dialog', { name: 'More Options' })).not.toBeInTheDocument();
  });

  test('navigates to admin-dashboard from more menu', () => {
    (useAuth as any).mockReturnValue({
      user: { uid: '123' },
      profile: { role: 'admin' },
      profileStatus: 'ready',
    });
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    fireEvent.click(screen.getByText('Admin Dashboard'));

    expect(mockNavigate).toHaveBeenCalledWith('admin-dashboard');
    expect(screen.queryByText('More Options')).not.toBeInTheDocument();
  });

  test('hides admin-dashboard from non-admin users', () => {
    (useAuth as any).mockReturnValue({
      user: { uid: '123' },
      profile: { role: 'user' },
      profileStatus: 'ready',
    });
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    expect(screen.queryByText('Admin Dashboard')).not.toBeInTheDocument();
  });

  test('hides admin-dashboard while the profile is still loading', () => {
    (useAuth as any).mockReturnValue({
      user: { uid: '123' },
      profile: { role: 'admin' },
      profileStatus: 'loading',
    });
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    expect(screen.queryByText('Admin Dashboard')).not.toBeInTheDocument();
  });

  test('navigates from more menu items', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    fireEvent.click(screen.getByTestId('nav-notifications-btn'));

    expect(mockNavigate).toHaveBeenCalledWith('notification-settings');
    expect(screen.queryByText('More Options')).not.toBeInTheDocument();
  });

  test('navigates to parts inventory from more menu', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    fireEvent.click(screen.getByTestId('nav-parts-btn'));

    expect(mockNavigate).toHaveBeenCalledWith('parts-inventory');
    expect(screen.queryByText('More Options')).not.toBeInTheDocument();
  });

  test('navigates to calendar from more menu', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    fireEvent.click(screen.getByTestId('nav-calendar-btn'));

    expect(mockNavigate).toHaveBeenCalledWith('calendar');
    expect(screen.queryByText('More Options')).not.toBeInTheDocument();
  });

  test('marks more tab active for calendar and other more-menu pages', () => {
    const { rerender } = render(
      <BottomNav
        currentPage="calendar"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    expect(screen.getByTestId('settings-button')).toHaveClass('active');
    expect(screen.getByTestId('dashboard-btn')).not.toHaveClass('active');

    rerender(
      <BottomNav
        currentPage="inspection-checklist"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    expect(screen.getByTestId('settings-button')).toHaveClass('active');
  });

  test('keeps analytics tab active only on analytics page', () => {
    render(
      <BottomNav
        currentPage="cost-analytics"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    expect(screen.getByTestId('nav-analytics-btn')).toHaveClass('active');
    expect(screen.getByTestId('settings-button')).not.toHaveClass('active');
  });

  test('navigates to checklist from more menu', () => {
    render(
      <BottomNav
        currentPage="dashboard"
        onNavigate={mockNavigate}
        onFeedback={mockFeedback}
        onSignOut={mockSignOut}
      />,
    );

    fireEvent.click(screen.getByTestId('settings-button'));
    fireEvent.click(screen.getByTestId('nav-checklist-btn'));

    expect(mockNavigate).toHaveBeenCalledWith('inspection-checklist');
    expect(screen.queryByText('More Options')).not.toBeInTheDocument();
  });
});
