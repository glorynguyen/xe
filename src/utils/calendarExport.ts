import { ScheduledMaintenanceReminder } from '../services/maintenanceSchedule';
import type { DistanceUnit } from './distance';
import { formatDistance } from './distance';

function padDatePart(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatIcsDate(date: Date): string {
  return [date.getFullYear(), padDatePart(date.getMonth() + 1), padDatePart(date.getDate())].join(
    '',
  );
}

function formatIcsDateTime(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string[] {
  const maxLineLength = 75;
  if (line.length <= maxLineLength) return [line];

  const folded: string[] = [];
  let remaining = line;

  folded.push(remaining.slice(0, maxLineLength));
  remaining = remaining.slice(maxLineLength);

  while (remaining.length > 0) {
    folded.push(` ${remaining.slice(0, maxLineLength - 1)}`);
    remaining = remaining.slice(maxLineLength - 1);
  }

  return folded;
}

function addDays(date: Date, days: number): Date {
  const nextDate = new Date(date);
  nextDate.setDate(nextDate.getDate() + days);
  return nextDate;
}

function getReminderStatus(reminder: ScheduledMaintenanceReminder): string {
  if (reminder.isOverdue) {
    return `Overdue by ${Math.abs(reminder.daysRemaining)} days`;
  }

  if (reminder.daysRemaining === 0) {
    return 'Due today';
  }

  return `Due in ${reminder.daysRemaining} days`;
}

function buildUid(reminder: ScheduledMaintenanceReminder): string {
  const vehicleId = encodeURIComponent(reminder.vehicle.id.toString());
  const reminderTypeId = encodeURIComponent(reminder.reminderType.id.toString());
  return `${vehicleId}-${reminderTypeId}-${formatIcsDate(reminder.dueDate)}@xe-maintenance`;
}

export function generateMaintenanceCalendarIcs(
  reminders: ScheduledMaintenanceReminder[],
  generatedAt: Date = new Date(),
  unit: DistanceUnit = 'km',
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//XE Maintenance Tracker//Maintenance Schedule//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:XE Maintenance Schedule',
    'X-WR-CALDESC:Upcoming vehicle maintenance reminders',
  ];

  reminders.forEach((reminder) => {
    const summary = `${reminder.vehicle.nickname}: ${reminder.reminderType.name}`;
    const targetOdometer = formatDistance(reminder.nextOdometer, unit);
    const description = [
      `Vehicle: ${reminder.vehicle.nickname}`,
      `Maintenance: ${reminder.reminderType.name}`,
      `Status: ${getReminderStatus(reminder)}`,
      `Target odometer: ${targetOdometer}`,
      `Remaining distance: ${formatDistance(reminder.kmRemaining, unit)}`,
    ].join('\n');

    lines.push(
      'BEGIN:VEVENT',
      `UID:${buildUid(reminder)}`,
      `DTSTAMP:${formatIcsDateTime(generatedAt)}`,
      `DTSTART;VALUE=DATE:${formatIcsDate(reminder.dueDate)}`,
      `DTEND;VALUE=DATE:${formatIcsDate(addDays(reminder.dueDate, 1))}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(description)}`,
      'END:VEVENT',
    );
  });

  lines.push('END:VCALENDAR');

  return lines.flatMap(foldIcsLine).join('\r\n');
}
