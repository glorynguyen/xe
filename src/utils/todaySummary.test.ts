import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  buildTodaySummary,
  documentItemKey,
  maintenanceItemKey,
  odometerItemKey,
  TodaySummaryInput,
} from './todaySummary';
import { MaintenanceRecord, Part, ReminderType, Vehicle, VehicleDocument } from '../types';

const NOW = new Date('2026-10-17T12:00:00Z');

const daysFromNow = (days: number) => new Date(NOW.getTime() + days * 86400000);

const vehicle = (overrides: Partial<Vehicle>): Vehicle => ({
  id: 'v1',
  userId: 'local',
  nickname: 'Civic',
  createdAt: new Date('2025-01-01'),
  updatedAt: new Date('2025-01-01'),
  ...overrides,
});

const record = (overrides: Partial<MaintenanceRecord>): MaintenanceRecord => ({
  id: crypto.randomUUID(),
  vehicleId: 'v1',
  userId: 'local',
  reminderTypeId: 'oil-change',
  date: new Date('2026-01-01'),
  odometer: 0,
  createdAt: new Date('2026-01-01'),
  ...overrides,
});

const reminderTypes: ReminderType[] = [
  {
    id: 'oil-change',
    name: 'Oil Change',
    icon: '🛢️',
    isCustom: false,
    defaultIntervalDays: 180,
    defaultIntervalKm: 5000,
  },
  {
    id: 'tires',
    name: 'Tire Rotation',
    icon: '🛞',
    isCustom: false,
    defaultIntervalDays: 365,
    defaultIntervalKm: 10000,
  },
  {
    id: 'brakes',
    name: 'Brake Pads',
    isCustom: false,
    defaultIntervalDays: 365,
    defaultIntervalKm: 20000,
  },
  {
    id: 'air-filter',
    name: 'Air Filter',
    isCustom: false,
    defaultIntervalDays: 365,
    defaultIntervalKm: 1000,
  },
];

const civic = vehicle({
  id: 'v1',
  nickname: 'Civic',
  currentOdometer: 42000,
  currentOdometerUpdatedAt: daysFromNow(-2),
  averageWeeklyKm: 0,
  isAverageWeeklyKmManual: true,
});

const civicRecords = [
  // Due 2026-08-28 → overdue by date.
  record({ reminderTypeId: 'oil-change', date: new Date('2026-03-01'), odometer: 40000 }),
  // Due in ~8 days → due soon.
  record({ reminderTypeId: 'tires', date: daysFromNow(-357), odometer: 35000 }),
  // Far away by date and distance → on track.
  record({ reminderTypeId: 'brakes', date: new Date('2026-09-01'), odometer: 41900 }),
  // Distance interval already exceeded → overdue by distance.
  record({ reminderTypeId: 'air-filter', date: new Date('2026-09-01'), odometer: 40500 }),
];

const document = (overrides: Partial<VehicleDocument>): VehicleDocument => ({
  id: 'd1',
  userId: 'local',
  vehicleId: 'v1',
  type: 'insurance',
  title: 'Insurance',
  expiryDate: daysFromNow(9),
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  ...overrides,
});

const part = (overrides: Partial<Part>): Part => ({
  id: 'p1',
  userId: 'local',
  name: 'Oil filter',
  quantity: 1,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  ...overrides,
});

const baseInput = (overrides: Partial<TodaySummaryInput> = {}): TodaySummaryInput => ({
  vehicles: [civic],
  maintenanceRecords: civicRecords,
  reminderTypes,
  documents: [],
  parts: [],
  fuelRecords: [],
  preferences: {},
  snoozes: {},
  now: NOW,
  ...overrides,
});

describe('buildTodaySummary', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('groups maintenance into overdue, due soon and on track', () => {
    const summary = buildTodaySummary(baseInput());

    expect(summary.overdue.map((item) => item.title)).toEqual(['Oil Change', 'Air Filter']);
    expect(summary.dueSoon.map((item) => item.title)).toEqual(['Tire Rotation']);
    expect(summary.onTrackCount).toBe(1);

    const airFilter = summary.overdue.find((item) => item.title === 'Air Filter');
    expect(airFilter).toMatchObject({
      kind: 'maintenance',
      dueByDistance: true,
      vehicleId: 'v1',
      vehicleName: 'Civic',
      reminderTypeId: 'air-filter',
      key: maintenanceItemKey('v1', 'air-filter'),
    });
  });

  test('orders overdue items by urgency (most overdue first)', () => {
    const summary = buildTodaySummary(baseInput());
    const [first] = summary.overdue;
    expect(first.kind === 'maintenance' && first.daysRemaining).toBeLessThan(0);
  });

  test('includes expiring and expired documents but not distant ones', () => {
    const summary = buildTodaySummary(
      baseInput({
        maintenanceRecords: [],
        documents: [
          document({ id: 'soon', title: 'Insurance', expiryDate: daysFromNow(9) }),
          document({
            id: 'expired',
            type: 'registration',
            title: 'Registration',
            expiryDate: daysFromNow(-3),
          }),
          document({ id: 'later', title: 'Road tax', expiryDate: daysFromNow(100) }),
        ],
      }),
    );

    expect(summary.overdue).toEqual([
      expect.objectContaining({ kind: 'document', title: 'Registration', icon: '📄' }),
    ]);
    expect(summary.dueSoon).toEqual([
      expect.objectContaining({ kind: 'document', title: 'Insurance', vehicleName: 'Civic' }),
    ]);
  });

  test('honours the document reminder window preference', () => {
    const summary = buildTodaySummary(
      baseInput({
        maintenanceRecords: [],
        documents: [document({ expiryDate: daysFromNow(9) })],
        preferences: { documentExpiryReminderDays: 7 },
      }),
    );

    expect(summary.dueSoon).toHaveLength(0);
  });

  test('only flags parts that have a restock threshold', () => {
    const summary = buildTodaySummary(
      baseInput({
        maintenanceRecords: [],
        parts: [
          part({ id: 'low', name: 'Oil filter', quantity: 1, minQuantity: 2 }),
          part({ id: 'zero-no-min', name: 'Wiper', quantity: 0 }),
          part({ id: 'stocked', name: 'Bulb', quantity: 5, minQuantity: 2 }),
        ],
      }),
    );

    expect(summary.dueSoon).toEqual([
      expect.objectContaining({ kind: 'part', title: 'Oil filter', quantity: 1 }),
    ]);
  });

  test('lists dated items before stock items', () => {
    const summary = buildTodaySummary(
      baseInput({
        parts: [part({ quantity: 0, minQuantity: 1 })],
      }),
    );

    expect(summary.dueSoon.map((item) => item.kind)).toEqual(['maintenance', 'part']);
  });

  test('excludes snoozed items and counts them', () => {
    const summary = buildTodaySummary(
      baseInput({
        documents: [document({ id: 'd1', expiryDate: daysFromNow(5) })],
        snoozes: {
          [maintenanceItemKey('v1', 'oil-change')]: daysFromNow(7).toISOString(),
          [documentItemKey('d1')]: daysFromNow(7).toISOString(),
          // Expired snooze should not hide anything.
          [maintenanceItemKey('v1', 'tires')]: daysFromNow(-1).toISOString(),
        },
      }),
    );

    expect(summary.overdue.map((item) => item.title)).toEqual(['Air Filter']);
    expect(summary.dueSoon.map((item) => item.title)).toEqual(['Tire Rotation']);
    expect(summary.snoozedCount).toBe(2);
  });

  test('asks for odometer readings on stale or never-read vehicles', () => {
    const vespa = vehicle({ id: 'v2', nickname: 'Vespa' });
    const stale = vehicle({
      id: 'v3',
      nickname: 'Truck',
      currentOdometer: 80000,
      currentOdometerUpdatedAt: daysFromNow(-30),
    });

    const summary = buildTodaySummary(
      baseInput({ vehicles: [civic, vespa, stale], maintenanceRecords: civicRecords }),
    );

    expect(summary.odometerCheckIns).toEqual([
      expect.objectContaining({ vehicleId: 'v2', vehicleName: 'Vespa', daysSinceReading: null }),
      expect.objectContaining({
        vehicleId: 'v3',
        daysSinceReading: 30,
        estimatedOdometer: 80000,
      }),
    ]);
  });

  test('treats a recent fuel fill-up as a fresh reading', () => {
    const stale = vehicle({
      id: 'v3',
      nickname: 'Truck',
      currentOdometer: 80000,
      currentOdometerUpdatedAt: daysFromNow(-30),
    });

    const summary = buildTodaySummary(
      baseInput({
        vehicles: [stale],
        maintenanceRecords: [],
        fuelRecords: [
          {
            id: 'f1',
            vehicleId: 'v3',
            userId: 'local',
            date: daysFromNow(-1),
            odometer: 80500,
            liters: 40,
            fullTank: true,
            createdAt: daysFromNow(-1),
          },
        ],
      }),
    );

    expect(summary.odometerCheckIns).toHaveLength(0);
  });

  test('hides snoozed odometer check-ins', () => {
    const vespa = vehicle({ id: 'v2', nickname: 'Vespa' });
    const summary = buildTodaySummary(
      baseInput({
        vehicles: [vespa],
        maintenanceRecords: [],
        snoozes: { [odometerItemKey('v2')]: daysFromNow(3).toISOString() },
      }),
    );

    expect(summary.odometerCheckIns).toHaveLength(0);
  });
});
