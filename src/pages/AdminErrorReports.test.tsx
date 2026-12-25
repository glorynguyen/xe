import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import AdminErrorReports from './AdminErrorReports';
import { useAuth } from '../contexts/AuthContext';
import { adminService } from '../services/adminService';

vi.mock('../contexts/AuthContext');
vi.mock('../services/adminService', () => ({
  adminService: {
    getAllErrorReports: vi.fn(),
  },
}));
vi.mock('../contexts/LanguageProvider', () => ({
  useLanguage: () => ({
    locale: 'en',
    t: (key: string) => ({
      adminLoading: 'Loading...',
      adminAccessDenied: 'Access denied',
      adminBack: 'Back to Admin',
      adminErrorReports: 'Error Reports',
      adminReportsCount: 'Reports: {count}',
      adminLoadingReports: 'Loading reports...',
      adminNoErrorReports: 'No error reports',
      adminTime: 'Time',
      adminError: 'Error',
      adminSource: 'Source',
      adminVersionCommit: 'Version / Commit',
      adminTechnicalDetails: 'Technical details',
      adminPage: 'Page',
      adminPlatform: 'Platform',
      adminLanguage: 'Language',
      adminOnline: 'Online',
      adminYes: 'Yes',
      adminNo: 'No',
      adminDateUnavailable: 'Date unavailable',
      adminLoadReportsFailed: 'Could not load reports',
    }[key] || key),
  }),
}));

describe('AdminErrorReports', () => {
  const onNavigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (adminService.getAllErrorReports as any).mockResolvedValue([{
      id: 'report-1',
      source: 'window.onerror',
      name: 'TypeError',
      message: 'Cannot read property',
      stack: 'TypeError: Cannot read property',
      componentStack: 'at App',
      appVersion: '1.2.3',
      commit: 'abc123',
      buildTime: '2026-12-25',
      page: '/dashboard',
      platform: 'iOS',
      language: 'en',
      online: true,
      fingerprint: 'fingerprint-1',
      timestamp: new Date('2026-12-25T08:00:00Z'),
    }]);
  });

  test('does not fetch reports while the profile is loading', () => {
    (useAuth as any).mockReturnValue({ profile: null, profileStatus: 'loading' });

    render(<AdminErrorReports onNavigate={onNavigate} />);

    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(adminService.getAllErrorReports).not.toHaveBeenCalled();
  });

  test('uses the shared button for the access-denied action', () => {
    (useAuth as any).mockReturnValue({ profile: { role: 'user' }, profileStatus: 'ready' });

    render(<AdminErrorReports onNavigate={onNavigate} />);

    const backButton = screen.getByRole('button', { name: 'Back to Admin' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--primary', 'primary-button');
    fireEvent.click(backButton);
    expect(onNavigate).toHaveBeenCalledWith('admin-dashboard');
    expect(adminService.getAllErrorReports).not.toHaveBeenCalled();
  });

  test('loads error reports and preserves the back navigation action', async () => {
    (useAuth as any).mockReturnValue({ profile: { role: 'admin' }, profileStatus: 'ready' });

    render(<AdminErrorReports onNavigate={onNavigate} />);

    expect(await screen.findByText('Cannot read property')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Error Reports' })).toBeInTheDocument();
    expect(screen.getByText('Reports: 1')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Error Reports' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);

    const backButton = screen.getByRole('button', { name: '← Back to Admin' });
    expect(backButton).toHaveClass('ui-button', 'ui-button--ghost', 'back-button');
    fireEvent.click(backButton);
    expect(onNavigate).toHaveBeenCalledWith('admin-dashboard');
    expect(adminService.getAllErrorReports).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Technical details'));
    await waitFor(() => expect(screen.getByText('TypeError: Cannot read property')).toBeVisible());
  });
});
