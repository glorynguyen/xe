export type DistanceUnit = 'km' | 'mi';

const KM_PER_MILE = 1.60934;

export function toDisplayUnit(km: number, unit: DistanceUnit): number {
  if (unit === 'mi') return km / KM_PER_MILE;
  return km;
}

export function toStorageUnit(value: number, unit: DistanceUnit): number {
  if (unit === 'mi') return value * KM_PER_MILE;
  return value;
}

export function formatDistance(km: number, unit: DistanceUnit): string {
  if (!Number.isFinite(km) || km < 0) return `— ${unit}`;
  const converted = Math.round(toDisplayUnit(km, unit));
  return `${new Intl.NumberFormat('en-US').format(converted)} ${unit}`;
}

export function distanceLabel(unit: DistanceUnit): string {
  return unit;
}

export function formatFuelEfficiencyWithUnit(
  value: number | undefined,
  unit: DistanceUnit,
): string {
  if (value === undefined || !Number.isFinite(value)) return 'Not enough data';
  const converted = unit === 'mi' ? value / KM_PER_MILE : value;
  return `${converted.toFixed(1)} ${unit}/L`;
}
