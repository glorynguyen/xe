import type { LocalVehicle } from '../services/localDb';
import { readVehicleRevision } from '../services/vehicleRevision';

type DateLike = Date | string | null | undefined;

function normalizeDateLike(value: unknown): DateLike {
  if (value == null || value instanceof Date || typeof value === 'string') return value;
  if (typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date ? date : undefined;
  }
  return undefined;
}

function normalizeRequiredDate(value: unknown, fallback: Date): Date {
  const normalized = normalizeDateLike(value);
  if (normalized instanceof Date) return normalized;
  if (typeof normalized === 'string') {
    const parsed = new Date(normalized);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return fallback;
}

export function mapFirestoreVehicleToLocal(
  data: Record<string, unknown>,
  userId: string,
  _reminderTypeIdMap?: ReadonlyMap<string, string>,
  now = new Date(),
): Omit<LocalVehicle, 'id'> {
  // ReminderType IDs are canonical Firestore document IDs across online/offline
  // Vehicle snapshots. Local Dexie IDs are resolved only at provider write boundaries.
  const sourceIntervals = data.reminderIntervals;
  const reminderIntervals: NonNullable<LocalVehicle['reminderIntervals']> = {};

  if (sourceIntervals && typeof sourceIntervals === 'object' && !Array.isArray(sourceIntervals)) {
    for (const [typeId, value] of Object.entries(sourceIntervals)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const interval = value as { km?: unknown; days?: unknown };
      const km =
        typeof interval.km === 'number' && Number.isFinite(interval.km) ? interval.km : undefined;
      const days =
        typeof interval.days === 'number' && Number.isFinite(interval.days)
          ? interval.days
          : undefined;
      if (km !== undefined || days !== undefined) {
        reminderIntervals[_reminderTypeIdMap?.get(typeId) || typeId] = {
          ...(km !== undefined ? { km } : {}),
          ...(days !== undefined ? { days } : {}),
        };
      }
    }
  }

  const currentOdometerUpdatedAt = normalizeDateLike(data.currentOdometerUpdatedAt);
  const purchaseDate = normalizeDateLike(data.purchaseDate);

  return {
    userId,
    nickname: data.nickname as string,
    model: data.model as string | undefined,
    year: data.year as number | undefined,
    oilChangeIntervalKm: data.oilChangeIntervalKm as number | undefined,
    oilChangeIntervalDays: data.oilChangeIntervalDays as number | undefined,
    averageWeeklyKm: data.averageWeeklyKm as number | undefined,
    isAverageWeeklyKmManual: data.isAverageWeeklyKmManual as boolean | undefined,
    currentOdometer: data.currentOdometer as number | null | undefined,
    currentOdometerUpdatedAt,
    purchasePrice: data.purchasePrice as number | null | undefined,
    purchaseDate,
    purchaseOdometer: data.purchaseOdometer as number | null | undefined,
    estimatedResaleValue: data.estimatedResaleValue as number | null | undefined,
    monthlyLoanPayment: data.monthlyLoanPayment as number | null | undefined,
    loanTermMonths: data.loanTermMonths as number | null | undefined,
    syncRevision: readVehicleRevision(data.revision),
    lifecycle: data.lifecycle === 'deleting' ? 'deleting' : 'active',
    reminderIntervals,
    createdAt: normalizeRequiredDate(data.createdAt, now),
    updatedAt: normalizeRequiredDate(data.updatedAt, now),
  };
}

export function mapLocalVehicleToFirestore(
  vehicle: LocalVehicle,
  userId: string,
  reminderIntervals: NonNullable<LocalVehicle['reminderIntervals']>,
  updatedAt = new Date(),
): Record<string, unknown> {
  return {
    userId,
    nickname: vehicle.nickname,
    model: vehicle.model,
    year: vehicle.year,
    // Apply legacy defaults only when the field is absent; zero and null are data.
    oilChangeIntervalKm:
      vehicle.oilChangeIntervalKm === undefined ? 5000 : vehicle.oilChangeIntervalKm,
    oilChangeIntervalDays:
      vehicle.oilChangeIntervalDays === undefined ? 180 : vehicle.oilChangeIntervalDays,
    averageWeeklyKm: vehicle.averageWeeklyKm,
    isAverageWeeklyKmManual: vehicle.isAverageWeeklyKmManual,
    currentOdometer: vehicle.currentOdometer,
    currentOdometerUpdatedAt: vehicle.currentOdometerUpdatedAt,
    purchasePrice: vehicle.purchasePrice,
    purchaseDate: vehicle.purchaseDate,
    purchaseOdometer: vehicle.purchaseOdometer,
    estimatedResaleValue: vehicle.estimatedResaleValue,
    monthlyLoanPayment: vehicle.monthlyLoanPayment,
    loanTermMonths: vehicle.loanTermMonths,
    reminderIntervals,
    createdAt: vehicle.createdAt,
    updatedAt,
  };
}
