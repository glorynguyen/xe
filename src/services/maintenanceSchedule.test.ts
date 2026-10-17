import { beforeEach, afterEach, describe, expect, test, vi } from 'vitest';
import { getScheduledMaintenanceReminders } from './maintenanceSchedule';
import { loadNotificationPreferences } from '../utils/notificationPreferences';
import { MaintenanceRecord, ReminderType, Vehicle } from '../types';

vi.mock('../utils/notificationPreferences', () => ({
  loadNotificationPreferences: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
// Mid-day UTC in a window with no DST transitions, so whole-day offsets are exact.
const NOW = new Date('2024-06-15T12:00:00Z');
const daysFromNow = (days: number) => new Date(NOW.getTime() + days * DAY_MS);

const DEFAULT_PREFERENCES = {
  enabled: true,
  daysBeforeReminder: 14,
  kmBeforeReminder: 500,
  documentExpiryReminderDays: 30,
};

const makeVehicle = (overrides: Partial<Vehicle> = {}): Vehicle => ({
  id: 'v1',
  userId: 'u1',
  nickname: 'Test Car',
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const makeRecord = (overrides: Partial<MaintenanceRecord> = {}): MaintenanceRecord => ({
  id: 'r1',
  vehicleId: 'v1',
  userId: 'u1',
  reminderTypeId: 'oil',
  date: NOW,
  odometer: 10000,
  createdAt: NOW,
  ...overrides,
});

const oilType: ReminderType = {
  id: 'oil',
  name: 'Oil Change',
  isCustom: false,
  defaultIntervalDays: 30,
  defaultIntervalKm: 5000,
};

const brakeType: ReminderType = {
  id: 'brake',
  name: 'Brake Pads',
  isCustom: false,
  defaultIntervalDays: 90,
  defaultIntervalKm: 5000,
};

describe('getScheduledMaintenanceReminders', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.mocked(loadNotificationPreferences).mockReturnValue(DEFAULT_PREFERENCES);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  test('returns an empty list when there are no vehicles', () => {
    const result = getScheduledMaintenanceReminders([], [makeRecord()], [oilType]);

    expect(result).toEqual([]);
  });

  test('skips reminder types that have no records for the vehicle', () => {
    const result = getScheduledMaintenanceReminders(
      [makeVehicle()],
      [makeRecord({ reminderTypeId: 'oil' })],
      [oilType, brakeType],
    );

    expect(result).toHaveLength(1);
    expect(result[0].reminderType.id).toBe('oil');
  });

  test('ignores records that belong to other vehicles or types', () => {
    const result = getScheduledMaintenanceReminders(
      [makeVehicle({ id: 'v1' })],
      [
        makeRecord({ id: 'r-other-vehicle', vehicleId: 'v2' }),
        makeRecord({ id: 'r-other-type', reminderTypeId: 'brake' }),
      ],
      [oilType],
    );

    expect(result).toEqual([]);
  });

  test('uses the most recent record for each reminder type', () => {
    const records = [
      makeRecord({ id: 'new', date: daysFromNow(-10), odometer: 9000 }),
      makeRecord({ id: 'old', date: daysFromNow(-100), odometer: 5000 }),
    ];

    const [reminder] = getScheduledMaintenanceReminders([makeVehicle()], records, [oilType]);

    // nextOdometer = latest record odometer (9000) + default km interval (5000)
    expect(reminder.nextOdometer).toBe(14000);
    expect(reminder.kmRemaining).toBe(5000);
  });

  test('uses the time-based due date when no driving estimate is available', () => {
    // Single record means no weekly km can be derived from history.
    const records = [makeRecord({ date: daysFromNow(-50), odometer: 10000 })];

    const [reminder] = getScheduledMaintenanceReminders([makeVehicle()], records, [oilType]);

    // 30-day interval from 50 days ago is 20 days overdue.
    expect(reminder.dueDate.getTime()).toBe(daysFromNow(-20).getTime());
    expect(reminder.daysRemaining).toBe(-20);
    expect(reminder.isOverdue).toBe(true);
    expect(reminder.isUpcoming).toBe(false);
    expect(reminder.nextOdometer).toBe(15000);
    expect(reminder.kmRemaining).toBe(5000);
  });

  test('uses the driving-based estimate when the vehicle has an average weekly km', () => {
    // 700 km/week = 100 km/day; 5000 km remaining = 50 days.
    const vehicle = makeVehicle({ averageWeeklyKm: 700, isAverageWeeklyKmManual: true });
    const records = [makeRecord({ date: daysFromNow(-50), odometer: 10000 })];

    const [reminder] = getScheduledMaintenanceReminders([vehicle], records, [oilType]);

    // The estimate takes precedence over the time-based date (which would be overdue).
    expect(reminder.dueDate.getTime()).toBe(daysFromNow(50).getTime());
    expect(reminder.daysRemaining).toBe(50);
    expect(reminder.isOverdue).toBe(false);
  });

  test('ignores a legacy stored averageWeeklyKm without the manual flag, matching Dashboard and Vehicle Detail', () => {
    // Legacy vehicle: stored 700 km/week but isAverageWeeklyKmManual is unset.
    // History derives 350 km/week (10000 -> 10350 over 7 days), which is what the
    // Dashboard and Vehicle Detail use when the flag is not set.
    // 15350 next odometer - 10350 current = 5000 km remaining; 5000 / 50 km per day = 100 days.
    const vehicle = makeVehicle({ averageWeeklyKm: 700 });
    const records = [
      makeRecord({ id: 'r1', date: daysFromNow(-14), odometer: 10000 }),
      makeRecord({ id: 'r2', date: daysFromNow(-7), odometer: 10350 }),
    ];

    const [reminder] = getScheduledMaintenanceReminders([vehicle], records, [oilType]);

    expect(reminder.nextOdometer).toBe(15350);
    expect(reminder.kmRemaining).toBe(5000);
    expect(reminder.dueDate.getTime()).toBe(daysFromNow(100).getTime());
    expect(reminder.daysRemaining).toBe(100);
  });

  test('uses a stored averageWeeklyKm when the manual flag is set', () => {
    // Same history (derives 350 km/week), but the user manually set 700 km/week.
    // 5000 km remaining / 100 km per day = 50 days.
    const vehicle = makeVehicle({ averageWeeklyKm: 700, isAverageWeeklyKmManual: true });
    const records = [
      makeRecord({ id: 'r1', date: daysFromNow(-14), odometer: 10000 }),
      makeRecord({ id: 'r2', date: daysFromNow(-7), odometer: 10350 }),
    ];

    const [reminder] = getScheduledMaintenanceReminders([vehicle], records, [oilType]);

    expect(reminder.dueDate.getTime()).toBe(daysFromNow(50).getTime());
    expect(reminder.daysRemaining).toBe(50);
  });

  test('derives average weekly km from record history when the vehicle has none set', () => {
    // 1400 km over 7 days = 1400 km/week = 200 km/day; 5000 km remaining = 25 days.
    const records = [
      makeRecord({ id: 'r1', date: daysFromNow(-14), odometer: 10000 }),
      makeRecord({ id: 'r2', date: daysFromNow(-7), odometer: 11400 }),
    ];

    const [reminder] = getScheduledMaintenanceReminders([makeVehicle()], records, [oilType]);

    expect(reminder.nextOdometer).toBe(16400);
    expect(reminder.kmRemaining).toBe(5000);
    expect(reminder.daysRemaining).toBe(25);
    expect(reminder.dueDate.getTime()).toBe(daysFromNow(25).getTime());
  });

  test('applies vehicle-specific reminder interval overrides', () => {
    const vehicle = makeVehicle({ reminderIntervals: { oil: { days: 60 } } });
    const records = [makeRecord({ date: daysFromNow(-50) })];

    const [reminder] = getScheduledMaintenanceReminders([vehicle], records, [oilType]);

    // 60-day override from 50 days ago is due in 10 days (overrides the 30-day default).
    expect(reminder.daysRemaining).toBe(10);
  });

  test('marks a reminder as upcoming when it is due within the day threshold', () => {
    // Due in 10 days; threshold is 14 days.
    const records = [makeRecord({ date: daysFromNow(-20) })];

    const [reminder] = getScheduledMaintenanceReminders([makeVehicle()], records, [oilType]);

    expect(reminder.daysRemaining).toBe(10);
    expect(reminder.isUpcoming).toBe(true);
    expect(reminder.isOverdue).toBe(false);
  });

  test('treats a reminder due today as upcoming, not overdue', () => {
    // Last service 30 days ago with a 30-day interval: due right now.
    const records = [makeRecord({ date: daysFromNow(-30) })];

    const [reminder] = getScheduledMaintenanceReminders([makeVehicle()], records, [oilType]);

    expect(reminder.daysRemaining).toBe(0);
    expect(reminder.isOverdue).toBe(false);
    expect(reminder.isUpcoming).toBe(true);
  });

  test('treats a reminder due exactly at the day threshold as upcoming', () => {
    // Due in exactly 14 days.
    const records = [makeRecord({ date: daysFromNow(-16) })];

    const [reminder] = getScheduledMaintenanceReminders([makeVehicle()], records, [oilType]);

    expect(reminder.daysRemaining).toBe(14);
    expect(reminder.isUpcoming).toBe(true);
  });

  test('marks a reminder as upcoming when remaining km is within the km threshold', () => {
    // Due in 30 days, but only 400 km remain (threshold is 500 km).
    const vehicle = makeVehicle({ currentOdometer: 14600 });
    const records = [makeRecord({ date: daysFromNow(0) })];

    const [reminder] = getScheduledMaintenanceReminders([vehicle], records, [oilType]);

    expect(reminder.daysRemaining).toBe(30);
    expect(reminder.kmRemaining).toBe(400);
    expect(reminder.isUpcoming).toBe(true);
  });

  test('is not upcoming when outside both the day and km thresholds', () => {
    // Due in 30 days with 5000 km remaining.
    const records = [makeRecord({ date: daysFromNow(0) })];

    const [reminder] = getScheduledMaintenanceReminders([makeVehicle()], records, [oilType]);

    expect(reminder.daysRemaining).toBe(30);
    expect(reminder.kmRemaining).toBe(5000);
    expect(reminder.isUpcoming).toBe(false);
    expect(reminder.isOverdue).toBe(false);
  });

  test('does not mark an overdue reminder as upcoming, even if km is within threshold', () => {
    // 20 days overdue, with only 200 km remaining.
    const vehicle = makeVehicle({ currentOdometer: 14800 });
    const records = [makeRecord({ date: daysFromNow(-50) })];

    const [reminder] = getScheduledMaintenanceReminders([vehicle], records, [oilType]);

    expect(reminder.isOverdue).toBe(true);
    expect(reminder.isUpcoming).toBe(false);
  });

  test('uses notification thresholds from saved preferences', () => {
    vi.mocked(loadNotificationPreferences).mockReturnValue({
      ...DEFAULT_PREFERENCES,
      daysBeforeReminder: 5,
      kmBeforeReminder: 100,
    });
    const records = [makeRecord({ date: daysFromNow(-20) })];

    // Due in 10 days with 5000 km remaining: outside the 5-day and 100-km thresholds.
    const [farReminder] = getScheduledMaintenanceReminders([makeVehicle()], records, [oilType]);
    expect(farReminder.isUpcoming).toBe(false);

    // Same due date, but only 50 km remain (inside the 100-km threshold).
    const nearVehicle = makeVehicle({ currentOdometer: 14950 });
    const [nearReminder] = getScheduledMaintenanceReminders([nearVehicle], records, [oilType]);
    expect(nearReminder.isUpcoming).toBe(true);
  });

  test('returns reminders sorted by due date, earliest first', () => {
    const vehicleOne = makeVehicle({ id: 'v1' });
    const vehicleTwo = makeVehicle({ id: 'v2' });
    // Same-day records keep each vehicle's weekly km undefined, so due dates are time-based.
    const records = [
      makeRecord({
        id: 'v1-brake',
        vehicleId: 'v1',
        reminderTypeId: 'brake',
        date: daysFromNow(-50),
      }),
      makeRecord({ id: 'v2-oil', vehicleId: 'v2', reminderTypeId: 'oil', date: daysFromNow(0) }),
      makeRecord({ id: 'v1-oil', vehicleId: 'v1', reminderTypeId: 'oil', date: daysFromNow(-50) }),
    ];

    const result = getScheduledMaintenanceReminders([vehicleTwo, vehicleOne], records, [
      brakeType,
      oilType,
    ]);

    expect(result.map((reminder) => `${reminder.vehicle.id}:${reminder.reminderType.id}`)).toEqual([
      'v1:oil',
      'v2:oil',
      'v1:brake',
    ]);
    expect(result[0].vehicle).toBe(vehicleOne);
  });
});
