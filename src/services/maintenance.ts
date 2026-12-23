import { MaintenanceRecord, MaintenanceReminder, Vehicle, ReminderType } from '../types';

export function calculateNextMaintenance(
  lastRecord: MaintenanceRecord,
  vehicle: Vehicle,
  reminderType: ReminderType,
  currentOdometer: number = 0,
): MaintenanceReminder {
  // Get interval from vehicle-specific settings or reminder type defaults
  const intervals = vehicle.reminderIntervals?.[reminderType.id];

  const daysInterval = intervals?.days || reminderType.defaultIntervalDays || 180;

  const kmInterval = intervals?.km || reminderType.defaultIntervalKm || 5000;

  const lastDate = new Date(lastRecord.date);
  const nextDate = new Date(lastDate);
  nextDate.setDate(nextDate.getDate() + daysInterval);

  const nextOdometer = lastRecord.odometer + kmInterval;

  const today = new Date();
  const daysRemaining = Math.ceil((nextDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  const kmRemaining = Math.max(0, nextOdometer - currentOdometer);
  let estimatedDaysBasedOnDriving: number | undefined;
  let estimatedNextMaintenanceDate: Date | undefined;

  if (vehicle.averageWeeklyKm && vehicle.averageWeeklyKm > 0) {
    const dailyKm = vehicle.averageWeeklyKm / 7;
    estimatedDaysBasedOnDriving = Math.max(0, Math.ceil(kmRemaining / dailyKm));

    estimatedNextMaintenanceDate = new Date();
    estimatedNextMaintenanceDate.setDate(
      estimatedNextMaintenanceDate.getDate() + estimatedDaysBasedOnDriving,
    );
  }

  return {
    vehicleId: lastRecord.vehicleId,
    reminderTypeId: reminderType.id,
    reminderTypeName: reminderType.name,
    nextChangeDate: nextDate,
    nextChangeOdometer: nextOdometer,
    daysRemaining,
    kmRemaining,
    estimatedDaysBasedOnDriving,
    estimatedNextMaintenanceDate,
  };
}

/**
 * Calculates average weekly km from the slope of date/odometer history.
 * Requires at least two valid records on different dates.
 */
export function calculateAverageWeeklyKm(records: MaintenanceRecord[]): number | undefined {
  const pointsByDay = new Map<string, { time: number; odometer: number }>();

  records.forEach((record) => {
    const date = new Date(record.date);
    const time = date.getTime();

    if (!Number.isFinite(time) || !Number.isFinite(record.odometer) || record.odometer < 0) {
      return;
    }

    const dayKey = date.toISOString().slice(0, 10);
    const dayTime = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    const existing = pointsByDay.get(dayKey);

    if (!existing || record.odometer > existing.odometer) {
      pointsByDay.set(dayKey, { time: dayTime, odometer: record.odometer });
    }
  });

  const sortedPoints = Array.from(pointsByDay.values()).sort((a, b) => a.time - b.time);
  if (sortedPoints.length < 2) return undefined;

  const nonDecreasingPoints = sortedPoints.reduce<typeof sortedPoints>((validPoints, point) => {
    const previous = validPoints[validPoints.length - 1];
    if (!previous || point.odometer >= previous.odometer) {
      validPoints.push(point);
    }
    return validPoints;
  }, []);

  if (nonDecreasingPoints.length < 2) return undefined;

  const firstTime = nonDecreasingPoints[0].time;
  const regressionPoints = nonDecreasingPoints.map((point) => ({
    days: (point.time - firstTime) / (1000 * 60 * 60 * 24),
    odometer: point.odometer,
  }));

  const meanDays =
    regressionPoints.reduce((sum, point) => sum + point.days, 0) / regressionPoints.length;
  const meanOdometer =
    regressionPoints.reduce((sum, point) => sum + point.odometer, 0) / regressionPoints.length;

  const { numerator, denominator } = regressionPoints.reduce(
    (acc, point) => {
      const daysOffset = point.days - meanDays;
      const odometerOffset = point.odometer - meanOdometer;
      return {
        numerator: acc.numerator + daysOffset * odometerOffset,
        denominator: acc.denominator + daysOffset * daysOffset,
      };
    },
    { numerator: 0, denominator: 0 },
  );

  if (denominator <= 0) return undefined;

  const dailyKm = numerator / denominator;
  if (dailyKm <= 0) return undefined;

  return Math.round(dailyKm * 7);
}

export function isMaintenanceDue(
  reminder: MaintenanceReminder,
  currentOdometer: number = 0,
  warningDays: number = 14, // Warn 2 weeks in advance
  warningKm: number = 500, // Warn 500km in advance
): boolean {
  return (
    reminder.daysRemaining <= warningDays ||
    (currentOdometer > 0 && reminder.kmRemaining <= warningKm)
  );
}

export function formatOdometerReading(km: number): string {
  return new Intl.NumberFormat('en-US').format(km) + ' km';
}

export function isValidDateValue(value: unknown): boolean {
  if (value instanceof Date) return Number.isFinite(value.getTime());
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  return Number.isFinite(new Date(value).getTime());
}

export function formatDateShort(date: Date): string {
  if (!isValidDateValue(date)) return 'Date unavailable';

  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(date));
}

export function getDaysUntilDue(dueDate: Date): number {
  const today = new Date();
  const due = new Date(dueDate);
  return Math.ceil((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function estimateCurrentOdometer(vehicle: Vehicle, records: MaintenanceRecord[]): number {
  // Ignore malformed legacy/imported readings. Math.max propagates NaN, which
  // would otherwise make the dashboard render `NaN km` for the whole vehicle.
  const maxOdometerFromRecords = records.reduce(
    (max, record) =>
      Number.isFinite(record.odometer) && record.odometer >= 0
        ? Math.max(max, record.odometer)
        : max,
    0,
  );
  const currentOdometer = vehicle.currentOdometer;
  const hasValidCurrentOdometer =
    typeof currentOdometer === 'number' && Number.isFinite(currentOdometer) && currentOdometer >= 0;

  if (!hasValidCurrentOdometer) {
    return maxOdometerFromRecords;
  }

  if (!vehicle.currentOdometerUpdatedAt) {
    return Math.max(currentOdometer, maxOdometerFromRecords);
  }

  const lastUpdated = new Date(vehicle.currentOdometerUpdatedAt);
  const today = new Date();
  const msDiff = today.getTime() - lastUpdated.getTime();

  if (msDiff <= 0) {
    return Math.max(currentOdometer, maxOdometerFromRecords);
  }

  const weeksDiff = msDiff / (1000 * 60 * 60 * 24 * 7);
  const weeklyKm =
    (vehicle.isAverageWeeklyKmManual
      ? vehicle.averageWeeklyKm
      : calculateAverageWeeklyKm(records)) || 0;

  const estimatedDistance = Math.round(weeksDiff * weeklyKm);
  const estimatedOdometer = currentOdometer + estimatedDistance;

  return Math.max(estimatedOdometer, maxOdometerFromRecords);
}
