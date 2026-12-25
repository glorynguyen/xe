import { render, screen, fireEvent, within } from '@testing-library/react';
import CalendarView from './CalendarView';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import {
  getScheduledMaintenanceReminders,
  ScheduledMaintenanceReminder,
} from '../services/maintenanceSchedule';
import { generateMaintenanceCalendarIcs } from '../utils/calendarExport';
import { getDaysRemaining } from '../utils/vehicleDocuments';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { Vehicle, MaintenanceRecord, ReminderType, VehicleDocument } from '../types';
import toast from 'react-hot-toast';

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
  useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
  useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useVehicleDocuments', () => ({
  useVehicleDocuments: vi.fn(),
}));

// Wrap real implementations in spies so individual tests can override them.
vi.mock('../services/maintenanceSchedule', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/maintenanceSchedule')>();
  return {
    ...actual,
    getScheduledMaintenanceReminders: vi.fn(actual.getScheduledMaintenanceReminders),
  };
});

vi.mock('../utils/calendarExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/calendarExport')>();
  return {
    ...actual,
    generateMaintenanceCalendarIcs: vi.fn(actual.generateMaintenanceCalendarIcs),
  };
});

vi.mock('../utils/vehicleDocuments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/vehicleDocuments')>();
  return {
    ...actual,
    getDaysRemaining: vi.fn(actual.getDaysRemaining),
  };
});

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('CalendarView Page', () => {
  const mockNavigate = vi.fn();
  const mockAddVehicle = vi.fn(async () => 'new-vehicle-id');
  const mockUpdateVehicle = vi.fn(async () => undefined);
  const mockDeleteVehicle = vi.fn(async () => undefined);
  const mockAddMaintenanceRecord = vi.fn(async () => undefined);
  const mockUpdateMaintenanceRecord = vi.fn(async () => undefined);
  const mockDeleteMaintenanceRecord = vi.fn(async () => undefined);
  const mockGetLastMaintenanceRecord = vi.fn(async () => null);
  const mockCreateCustomType = vi.fn(async () => 'oil-change');
  const mockUpdateReminderType = vi.fn(async () => undefined);
  const mockDeleteReminderType = vi.fn(async () => undefined);

  // We will freeze date to 2026-05-20 for testing consistency
  const systemDate = new Date('2026-05-20T12:00:00Z');

  const mockVehicles: Vehicle[] = [
    {
      id: 'v1',
      userId: 'u1',
      nickname: 'Civic',
      createdAt: new Date(),
      updatedAt: new Date(),
      reminderIntervals: {
        'oil-change': { km: 5000, days: 30 },
      },
    },
  ];

  const mockRecords: MaintenanceRecord[] = [
    {
      id: 'r1',
      vehicleId: 'v1',
      userId: 'u1',
      reminderTypeId: 'oil-change',
      date: new Date('2026-05-10T12:00:00Z'),
      odometer: 10000,
      createdAt: new Date(),
    },
  ];

  const mockReminderTypes: ReminderType[] = [
    { id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false },
  ];

  const getVehiclesHookValue = (
    vehicles: Vehicle[] = mockVehicles,
    loading = false,
  ): ReturnType<typeof useVehicles> => ({
    vehicles,
    loading,
    addVehicle: mockAddVehicle,
    updateVehicle: mockUpdateVehicle,
    deleteVehicle: mockDeleteVehicle,
  });

  const getMaintenanceRecordsHookValue = (
    maintenanceRecords: MaintenanceRecord[] = mockRecords,
    loading = false,
  ): ReturnType<typeof useMaintenanceRecords> => ({
    maintenanceRecords,
    loading,
    addMaintenanceRecord: mockAddMaintenanceRecord,
    updateMaintenanceRecord: mockUpdateMaintenanceRecord,
    deleteMaintenanceRecord: mockDeleteMaintenanceRecord,
    getLastMaintenanceRecord: mockGetLastMaintenanceRecord,
  });

  const getReminderTypesHookValue = (
    reminderTypes: ReminderType[] = mockReminderTypes,
    loading = false,
  ): ReturnType<typeof useReminderTypes> => ({
    reminderTypes,
    loading,
    createCustomType: mockCreateCustomType,
    updateReminderType: mockUpdateReminderType,
    deleteReminderType: mockDeleteReminderType,
  });

  const getDocumentsHookValue = (
    documents: VehicleDocument[] = [],
  ): ReturnType<typeof useVehicleDocuments> =>
    ({
      documents,
      loading: false,
    }) as unknown as ReturnType<typeof useVehicleDocuments>;

  const makeDocument = (overrides: Partial<VehicleDocument>): VehicleDocument => ({
    id: 'd1',
    userId: 'u1',
    vehicleId: 'v1',
    type: 'insurance',
    title: 'Insurance Policy',
    expiryDate: new Date(2026, 4, 15, 12),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  const makeReminder = (
    overrides: Partial<ScheduledMaintenanceReminder>,
  ): ScheduledMaintenanceReminder => ({
    vehicle: mockVehicles[0],
    reminderType: mockReminderTypes[0],
    dueDate: new Date(2026, 4, 15, 12),
    daysRemaining: 10,
    isOverdue: false,
    isUpcoming: false,
    nextOdometer: 15000,
    kmRemaining: 1000,
    ...overrides,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(systemDate);

    vi.mocked(useVehicles).mockReturnValue(getVehiclesHookValue());
    vi.mocked(useMaintenanceRecords).mockReturnValue(getMaintenanceRecordsHookValue());
    vi.mocked(useReminderTypes).mockReturnValue(getReminderTypesHookValue());
    vi.mocked(useVehicleDocuments).mockReturnValue(getDocumentsHookValue());

    // mockReset restores the original (real) implementation passed to vi.fn
    vi.mocked(getScheduledMaintenanceReminders).mockReset();
    vi.mocked(generateMaintenanceCalendarIcs).mockReset();
    vi.mocked(getDaysRemaining).mockReset();

    globalThis.URL.createObjectURL = vi.fn(() => 'mock-url');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('renders loading state', () => {
    vi.mocked(useVehicles).mockReturnValue(getVehiclesHookValue([], true));
    render(<CalendarView onNavigate={mockNavigate} />);
    expect(screen.getByText('Loading maintenance schedule...')).toBeInTheDocument();
  });

  test('renders correct current month title and weekday headers', () => {
    render(<CalendarView onNavigate={mockNavigate} />);
    expect(screen.getByText('May 2026')).toBeInTheDocument();
    expect(screen.getByText('Sun')).toBeInTheDocument();
    expect(screen.getByText('Mon')).toBeInTheDocument();
    expect(screen.getByText('Tue')).toBeInTheDocument();
    expect(screen.getByText('Wed')).toBeInTheDocument();
    expect(screen.getByText('Thu')).toBeInTheDocument();
    expect(screen.getByText('Fri')).toBeInTheDocument();
    expect(screen.getByText('Sat')).toBeInTheDocument();
  });

  test('navigates next and previous months', () => {
    render(<CalendarView onNavigate={mockNavigate} />);

    // Next Month
    const nextBtn = screen.getByLabelText('Next Month');
    fireEvent.click(nextBtn);
    expect(screen.getByText('June 2026')).toBeInTheDocument();

    // Prev Month
    const prevBtn = screen.getByLabelText('Previous Month');
    fireEvent.click(prevBtn);
    expect(screen.getByText('May 2026')).toBeInTheDocument();

    // Jump to Today
    fireEvent.click(nextBtn); // Go to June
    const todayBtn = screen.getByText('Today');
    fireEvent.click(todayBtn);
    expect(screen.getByText('May 2026')).toBeInTheDocument();
  });

  test('calculates and renders due reminder on correct day cell', () => {
    // Civic last oil change was May 10, 2026.
    // Interval is 30 days.
    // Odometer is not calculated to trigger early, so it's strictly due on June 9, 2026 (May 10 + 30 days).
    render(<CalendarView onNavigate={mockNavigate} />);

    // Switch to June 2026 where the task is due
    const nextBtn = screen.getByLabelText('Next Month');
    fireEvent.click(nextBtn);

    // Find cell for June 9
    const cell = screen.getByLabelText('Day 9, 1 reminders');
    expect(cell).toBeInTheDocument();
    expect(cell).toHaveTextContent('Civic');
  });

  test('filters list by selected calendar day cell click', () => {
    render(<CalendarView onNavigate={mockNavigate} />);

    // Civic oil change is due June 9, 2026.
    const nextBtn = screen.getByLabelText('Next Month');
    fireEvent.click(nextBtn);

    // Click day 9
    const cell = screen.getByLabelText('Day 9, 1 reminders');
    fireEvent.click(cell);

    // Header updates
    expect(screen.getByText('Reminders for Tuesday, June 9, 2026')).toBeInTheDocument();

    // List item should exist
    const items = screen.getAllByTestId('schedule-item');
    expect(items.length).toBe(1);
    expect(items[0]).toHaveTextContent('Oil Change');
    expect(items[0]).toHaveTextContent('Civic');
  });

  test('navigates back to dashboard on back button click', () => {
    render(<CalendarView onNavigate={mockNavigate} />);
    const backBtn = screen.getByLabelText('Back to Dashboard');
    fireEvent.click(backBtn);
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('quick actions use shared buttons and preserve page navigations', () => {
    render(<CalendarView onNavigate={mockNavigate} />);

    const backBtn = screen.getByRole('button', { name: 'Back to Dashboard' });
    expect(backBtn).toHaveClass('ui-button', 'ui-button--ghost', 'back-btn');

    const exportBtn = screen.getByRole('button', { name: 'Export Calendar' });
    expect(exportBtn).toHaveClass('ui-button', 'ui-button--primary', 'calendar-export-btn');
    expect(exportBtn).toBeEnabled();

    const previousBtn = screen.getByLabelText('Previous Month');
    const nextBtn = screen.getByLabelText('Next Month');
    const todayBtn = screen.getByRole('button', { name: 'Today' });
    expect(previousBtn).toHaveClass('ui-button', 'ui-button--ghost', 'month-nav-btn');
    expect(nextBtn).toHaveClass('ui-button', 'ui-button--ghost', 'month-nav-btn');
    expect(todayBtn).toHaveClass('ui-button', 'ui-button--secondary', 'today-btn');

    fireEvent.click(nextBtn);

    const addBtn = screen.getByRole('button', { name: '+ Record' });
    expect(addBtn).toHaveClass('ui-button', 'ui-button--primary', 'btn-primary-sm');
    fireEvent.click(addBtn);
    expect(mockNavigate).toHaveBeenCalledWith(
      'add-maintenance-record',
      'v1',
      undefined,
      'oil-change',
    );

    const detailBtn = screen.getByRole('button', { name: 'View Detail' });
    expect(detailBtn).toHaveClass('ui-button', 'ui-button--secondary', 'btn-secondary-sm');
    fireEvent.click(detailBtn);
    expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', 'v1');
  });

  test('exports schedule as an ICS calendar file', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<CalendarView onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: 'Export Calendar' }));

    expect(globalThis.URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(clickSpy).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Maintenance calendar exported');

    clickSpy.mockRestore();
  });

  test('shows an error toast when ICS generation fails', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(generateMaintenanceCalendarIcs).mockImplementation(() => {
      throw new Error('boom');
    });

    render(<CalendarView onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export Calendar' }));

    expect(toast.error).toHaveBeenCalledWith('Failed to export calendar');
    expect(toast.success).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith('Calendar export error:', expect.any(Error));
    consoleSpy.mockRestore();
  });

  test('disables export and shows empty month message when there are no reminders', () => {
    vi.mocked(useVehicles).mockReturnValue(getVehiclesHookValue([]));
    render(<CalendarView onNavigate={mockNavigate} />);

    expect(screen.getByRole('button', { name: 'Export Calendar' })).toBeDisabled();
    expect(screen.getByText('Due in May 2026')).toBeInTheDocument();
    expect(screen.getByText('No maintenance items scheduled for this month.')).toBeInTheDocument();
  });

  test('disables export while loading records or reminder types', () => {
    vi.mocked(useMaintenanceRecords).mockReturnValue(getMaintenanceRecordsHookValue([], true));
    const { unmount } = render(<CalendarView onNavigate={mockNavigate} />);
    expect(screen.getByRole('button', { name: 'Export Calendar' })).toBeDisabled();
    expect(screen.getByText('Loading maintenance schedule...')).toBeInTheDocument();
    unmount();

    vi.mocked(useMaintenanceRecords).mockReturnValue(getMaintenanceRecordsHookValue());
    vi.mocked(useReminderTypes).mockReturnValue(getReminderTypesHookValue([], true));
    render(<CalendarView onNavigate={mockNavigate} />);
    expect(screen.getByText('Loading maintenance schedule...')).toBeInTheDocument();
    expect(getScheduledMaintenanceReminders).not.toHaveBeenCalled();
  });

  test('toggles day selection by clicking the same cell twice', () => {
    render(<CalendarView onNavigate={mockNavigate} />);
    const cell = screen.getByLabelText('Day 12, 0 reminders');

    fireEvent.click(cell);
    expect(cell).toHaveClass('selected-day');
    expect(screen.getByText('Reminders for Tuesday, May 12, 2026')).toBeInTheDocument();
    expect(screen.getByText('No maintenance items scheduled for this day.')).toBeInTheDocument();

    fireEvent.click(cell);
    expect(cell).not.toHaveClass('selected-day');
    expect(screen.getByText('Due in May 2026')).toBeInTheDocument();
  });

  test('supports keyboard selection with Enter and Space, ignoring other keys', () => {
    render(<CalendarView onNavigate={mockNavigate} />);
    const cell = screen.getByLabelText('Day 12, 0 reminders');

    fireEvent.keyDown(cell, { key: 'a' });
    expect(cell).not.toHaveClass('selected-day');

    fireEvent.keyDown(cell, { key: 'Enter' });
    expect(cell).toHaveClass('selected-day');

    fireEvent.keyDown(cell, { key: ' ' });
    expect(cell).not.toHaveClass('selected-day');
  });

  test('clears selected day when changing months', () => {
    render(<CalendarView onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByLabelText('Day 12, 0 reminders'));
    fireEvent.click(screen.getByLabelText('Next Month'));
    expect(screen.getByText('Due in June 2026')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Day 12, 0 reminders'));
    fireEvent.click(screen.getByLabelText('Previous Month'));
    expect(screen.getByText('Due in May 2026')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Day 12, 0 reminders'));
    fireEvent.click(screen.getByText('Today'));
    expect(screen.getByText('Due in May 2026')).toBeInTheDocument();
  });

  test('highlights today and marks padding days', () => {
    vi.setSystemTime(new Date(2026, 4, 20, 12));
    render(<CalendarView onNavigate={mockNavigate} />);

    expect(screen.getByLabelText('Day 20, 0 reminders')).toHaveClass('today-day');
    // May 2026 starts on Friday (Apr 26-30 padding) and ends on Sunday (Jun 1-6 padding)
    const day30Cells = screen.getAllByLabelText(/^Day 30,/);
    expect(day30Cells).toHaveLength(2);
    expect(day30Cells[0]).toHaveClass('padding-day');
    expect(day30Cells[1]).not.toHaveClass('padding-day');
    const day6Cells = screen.getAllByLabelText(/^Day 6,/);
    expect(day6Cells[day6Cells.length - 1]).toHaveClass('padding-day');
  });

  test('wraps from January back to December of the previous year', () => {
    vi.setSystemTime(new Date(2026, 0, 15, 12));
    render(<CalendarView onNavigate={mockNavigate} />);

    expect(screen.getByText('January 2026')).toBeInTheDocument();
    // Jan 1 2026 is a Thursday -> Dec 28-31 2025 padding
    expect(screen.getAllByLabelText(/^Day 31,/)[0]).toHaveClass('padding-day');

    fireEvent.click(screen.getByLabelText('Previous Month'));
    expect(screen.getByText('December 2025')).toBeInTheDocument();
  });

  test('wraps from December forward to January of the next year', () => {
    vi.setSystemTime(new Date(2026, 11, 15, 12));
    render(<CalendarView onNavigate={mockNavigate} />);

    expect(screen.getByText('December 2026')).toBeInTheDocument();
    // Dec 31 2026 is a Thursday -> Jan 1-2 2027 padding
    const day1Cells = screen.getAllByLabelText(/^Day 1,/);
    expect(day1Cells[day1Cells.length - 1]).toHaveClass('padding-day');

    fireEvent.click(screen.getByLabelText('Next Month'));
    expect(screen.getByText('January 2027')).toBeInTheDocument();
  });

  describe('reminder statuses', () => {
    const overdue = makeReminder({
      dueDate: new Date(2026, 4, 14, 12),
      daysRemaining: -5,
      isOverdue: true,
      reminderType: { id: 'tires', name: 'Tire Rotation', icon: '🛞', isCustom: false },
    });
    const dueToday = makeReminder({
      dueDate: new Date(2026, 4, 11, 12),
      daysRemaining: 0,
      isUpcoming: true,
      reminderType: { id: 'brakes', name: 'Brake Check', icon: '🛑', isCustom: false },
    });
    const upcoming = makeReminder({
      dueDate: new Date(2026, 4, 16, 12),
      daysRemaining: 5,
      isUpcoming: true,
    });
    const future = makeReminder({
      dueDate: new Date(2026, 4, 25, 12),
      daysRemaining: 40,
      reminderType: { id: 'filter', name: 'Air Filter', icon: '🌬️', isCustom: false },
    });
    const nextMonth = makeReminder({ dueDate: new Date(2026, 5, 15, 12) });
    const nextYear = makeReminder({ dueDate: new Date(2027, 4, 15, 12) });

    beforeEach(() => {
      vi.mocked(getScheduledMaintenanceReminders).mockReturnValue([
        future,
        upcoming,
        overdue,
        nextMonth,
        dueToday,
        nextYear,
      ]);
    });

    test('renders sorted month list with correct status labels', () => {
      render(<CalendarView onNavigate={mockNavigate} />);

      const items = screen.getAllByTestId('schedule-item');
      expect(items).toHaveLength(4);
      expect(items[0]).toHaveTextContent('Brake Check');
      expect(items[1]).toHaveTextContent('Tire Rotation');
      expect(items[2]).toHaveTextContent('Oil Change');
      expect(items[3]).toHaveTextContent('Air Filter');

      expect(within(items[0]).getByText('Due Today')).toHaveClass('status-badge', 'due-now');
      expect(within(items[1]).getByText('Overdue by 5 days')).toHaveClass('overdue');
      expect(within(items[2]).getByText('Due in 5 days')).toHaveClass('upcoming');
      expect(within(items[3]).getByText('Due in 40 days')).toHaveClass('future');
      expect(items[0]).toHaveTextContent('Date: May 11, 2026');
    });

    test('renders day badges with status classes', () => {
      render(<CalendarView onNavigate={mockNavigate} />);

      const badge = (day: number) =>
        screen.getByLabelText(`Day ${day}, 1 reminders`).querySelector('.day-badge');

      expect(badge(14)).toHaveClass('status-overdue');
      expect(badge(14)).toHaveAttribute('title', 'Civic: Tire Rotation');
      expect(badge(11)).toHaveClass('status-upcoming');
      expect(badge(16)).toHaveClass('status-upcoming');
      expect(badge(25)).toHaveClass('status-future');
    });

    test('shows only reminders for the selected day', () => {
      render(<CalendarView onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByLabelText('Day 14, 1 reminders'));
      const items = screen.getAllByTestId('schedule-item');
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent('Tire Rotation');
    });
  });

  describe('vehicle documents overlay', () => {
    const expired = makeDocument({
      id: 'doc-expired',
      title: 'Old Registration',
      type: 'registration',
      expiryDate: new Date(2026, 4, 12, 12),
    });
    const expiresToday = makeDocument({
      id: 'doc-today',
      title: 'Inspection Cert',
      type: 'inspection',
      expiryDate: new Date(2026, 4, 13, 12),
    });
    const expiringSoon = makeDocument({
      id: 'doc-soon',
      title: 'Insurance Policy',
      expiryDate: new Date(2026, 4, 18, 12),
    });
    const expiringLater = makeDocument({
      id: 'doc-later',
      title: 'Road Tax',
      type: 'road-tax',
      vehicleId: 'missing-vehicle',
      expiryDate: new Date(2026, 4, 22, 12),
    });
    const nextMonthDoc = makeDocument({
      id: 'doc-next-month',
      title: 'Emission Test',
      type: 'emission',
      expiryDate: new Date(2026, 5, 15, 12),
    });
    const nextYearDoc = makeDocument({
      id: 'doc-next-year',
      title: 'License',
      type: 'license',
      expiryDate: new Date(2027, 4, 15, 12),
    });

    const daysById: Record<string, number> = {
      'doc-expired': -3,
      'doc-today': 0,
      'doc-soon': 10,
      'doc-later': 60,
      'doc-next-month': 45,
      'doc-next-year': 400,
    };

    beforeEach(() => {
      vi.mocked(useVehicleDocuments).mockReturnValue(
        getDocumentsHookValue([
          expiringLater,
          nextMonthDoc,
          expiringSoon,
          expired,
          nextYearDoc,
          expiresToday,
        ]),
      );
      vi.mocked(getDaysRemaining).mockImplementation(
        (doc) => daysById[(doc as VehicleDocument).id] ?? 0,
      );
      vi.mocked(getScheduledMaintenanceReminders).mockReturnValue([]);
    });

    test('lists current month documents sorted by expiry with status labels', () => {
      render(<CalendarView onNavigate={mockNavigate} />);

      const docs = screen.getAllByTestId('schedule-document');
      expect(docs).toHaveLength(4);
      expect(docs[0]).toHaveTextContent('Old Registration');
      expect(docs[1]).toHaveTextContent('Inspection Cert');
      expect(docs[2]).toHaveTextContent('Insurance Policy');
      expect(docs[3]).toHaveTextContent('Road Tax');

      expect(within(docs[0]).getByText('Expired 3 days ago')).toHaveClass('overdue');
      expect(within(docs[1]).getByText('Expires Today')).toHaveClass('due-now');
      expect(within(docs[2]).getByText('Expires in 10 days')).toHaveClass('upcoming');
      expect(within(docs[3]).getByText('Expires in 60 days')).toHaveClass('future');

      expect(docs[0]).toHaveTextContent('Vehicle: Civic');
      expect(docs[3]).toHaveTextContent('Vehicle: Unknown vehicle');
      expect(docs[0]).toHaveTextContent('Expires: May 12, 2026');
      expect(
        screen.queryByText('No maintenance items scheduled for this month.'),
      ).not.toBeInTheDocument();
    });

    test('renders document badges on calendar cells', () => {
      render(<CalendarView onNavigate={mockNavigate} />);

      const expiredBadge = screen.getByLabelText('Day 12, 0 reminders').querySelector('.day-badge');
      expect(expiredBadge).toHaveClass('status-overdue');
      expect(expiredBadge).toHaveAttribute('title', 'Civic: Old Registration expires');
      expect(expiredBadge).toHaveTextContent('📄');

      const laterBadge = screen.getByLabelText('Day 22, 0 reminders').querySelector('.day-badge');
      expect(laterBadge).toHaveClass('status-upcoming');
      expect(laterBadge).toHaveAttribute('title', 'Unknown vehicle: Road Tax expires');
    });

    test('shows only the selected day documents and navigates to documents page', () => {
      render(<CalendarView onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByLabelText('Day 18, 0 reminders'));
      const docs = screen.getAllByTestId('schedule-document');
      expect(docs).toHaveLength(1);
      expect(docs[0]).toHaveTextContent('Insurance Policy');
      expect(
        screen.queryByText('No maintenance items scheduled for this day.'),
      ).not.toBeInTheDocument();

      const viewButton = within(docs[0]).getByRole('button', { name: 'View' });
      expect(viewButton).toHaveClass('ui-button', 'ui-button--secondary', 'btn-secondary-sm');
      fireEvent.click(viewButton);
      expect(mockNavigate).toHaveBeenCalledWith('vehicle-documents', 'v1');
    });

    test('shows empty message for a selected day with no documents or reminders', () => {
      render(<CalendarView onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByLabelText('Day 20, 0 reminders'));
      expect(screen.queryAllByTestId('schedule-document')).toHaveLength(0);
      expect(screen.getByText('No maintenance items scheduled for this day.')).toBeInTheDocument();
    });
  });
});
