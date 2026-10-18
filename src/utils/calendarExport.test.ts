import { describe, expect, test, vi } from 'vitest';
import { ScheduledMaintenanceReminder } from '../services/maintenanceSchedule';
import { generateMaintenanceCalendarIcs, escapeIcsText, formatIcsDate } from './calendarExport';

describe('Calendar Export Utilities', () => {
  const reminder: ScheduledMaintenanceReminder = {
    vehicle: {
      id: 'v1',
      userId: 'u1',
      nickname: 'Civic, Daily',
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
    },
    reminderType: {
      id: 'oil-change',
      name: 'Oil Change',
      isCustom: false,
    },
    dueDate: new Date('2026-06-09T12:00:00Z'),
    daysRemaining: 20,
    isOverdue: false,
    isUpcoming: false,
    nextOdometer: 15000,
    kmRemaining: 5000,
  };

  const unfoldIcs = (ics: string) => ics.replace(/\r\n /g, '');

  test('formats all-day dates for ICS', () => {
    expect(formatIcsDate(new Date(2026, 5, 9))).toBe('20260609');
  });

  test('escapes reserved ICS text characters', () => {
    expect(escapeIcsText('A, B; C\\D\nE')).toBe('A\\, B\\; C\\\\D\\nE');
  });

  test('generates an ICS calendar with maintenance events', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-20T10:30:00Z'));

    const ics = generateMaintenanceCalendarIcs([reminder]);

    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('VERSION:2.0');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('UID:v1-oil-change-20260609@xe-maintenance');
    expect(ics).toContain('DTSTAMP:20260520T103000Z');
    expect(ics).toContain('DTSTART;VALUE=DATE:20260609');
    expect(ics).toContain('DTEND;VALUE=DATE:20260610');
    expect(ics).toContain('SUMMARY:Civic\\, Daily: Oil Change');
    expect(ics).toContain('Target odometer: 15\\,000 km');
    expect(ics).toContain('END:VCALENDAR');

    vi.useRealTimers();
  });

  test('describes overdue reminders with the number of days overdue', () => {
    const ics = generateMaintenanceCalendarIcs([
      { ...reminder, daysRemaining: -3, isOverdue: true },
    ]);

    expect(unfoldIcs(ics)).toContain('Status: Overdue by 3 days');
  });

  test('describes reminders due today', () => {
    const ics = generateMaintenanceCalendarIcs([{ ...reminder, daysRemaining: 0 }]);

    expect(unfoldIcs(ics)).toContain('Status: Due today');
  });
});
