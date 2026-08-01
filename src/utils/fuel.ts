import { FuelRecord } from '../types';

export interface FuelEntry extends FuelRecord {
  distanceSinceLast?: number;
  kmPerLiter?: number;
  costPerKm?: number;
}

export interface FuelSummary {
  fillUpCount: number;
  totalLiters: number;
  totalCost: number;
  totalDistance: number;
  averageKmPerLiter?: number;
  lastOdometer?: number;
}

export function sortFuelRecords(records: FuelRecord[]): FuelRecord[] {
  return [...records].sort((a, b) => {
    const dateDelta = new Date(a.date).getTime() - new Date(b.date).getTime();
    if (dateDelta !== 0) return dateDelta;
    return a.odometer - b.odometer;
  });
}

export function buildFuelEntries(records: FuelRecord[]): FuelEntry[] {
  const sorted = sortFuelRecords(records);

  return sorted.map((record, index) => {
    const previous = sorted[index - 1];
    const distanceSinceLast = previous ? record.odometer - previous.odometer : undefined;
    const validDistance = distanceSinceLast !== undefined && distanceSinceLast > 0;
    const kmPerLiter =
      validDistance && record.fullTank && record.liters > 0
        ? distanceSinceLast / record.liters
        : undefined;
    const costPerKm =
      validDistance && record.totalCost !== undefined
        ? record.totalCost / distanceSinceLast
        : undefined;

    return {
      ...record,
      ...(validDistance && { distanceSinceLast }),
      ...(kmPerLiter !== undefined && { kmPerLiter }),
      ...(costPerKm !== undefined && { costPerKm }),
    };
  });
}

export function summarizeFuelRecords(records: FuelRecord[]): FuelSummary {
  const entries = buildFuelEntries(records);
  const economyEntries = entries.filter(
    (entry) => entry.distanceSinceLast !== undefined && entry.kmPerLiter !== undefined,
  );
  const totalDistance = economyEntries.reduce(
    (sum, entry) => sum + (entry.distanceSinceLast ?? 0),
    0,
  );
  const litersForEconomy = economyEntries.reduce((sum, entry) => sum + entry.liters, 0);

  return {
    fillUpCount: records.length,
    totalLiters: records.reduce((sum, record) => sum + record.liters, 0),
    totalCost: records.reduce((sum, record) => sum + (record.totalCost ?? 0), 0),
    totalDistance,
    averageKmPerLiter:
      totalDistance > 0 && litersForEconomy > 0 ? totalDistance / litersForEconomy : undefined,
    lastOdometer: entries.at(-1)?.odometer,
  };
}

export function formatFuelEfficiency(value?: number): string {
  if (value === undefined || !Number.isFinite(value)) return 'Not enough data';
  return `${value.toFixed(1)} km/L`;
}

export interface FuelTrend {
  economyValue: number | undefined;
  trendDirection: 'improving' | 'worsening' | 'stable' | 'none';
}

export function getRecentFuelTrend(records: FuelRecord[]): FuelTrend {
  const entries = buildFuelEntries(records).filter((entry) => entry.kmPerLiter !== undefined);
  if (entries.length === 0) {
    return { economyValue: undefined, trendDirection: 'none' };
  }
  if (entries.length === 1) {
    return { economyValue: entries[0].kmPerLiter, trendDirection: 'none' };
  }

  const recentEntry = entries[entries.length - 1];
  const recentEconomy = recentEntry.kmPerLiter;

  const previousEntries = entries.slice(0, -1);
  const prevDistance = previousEntries.reduce((sum, e) => sum + (e.distanceSinceLast ?? 0), 0);
  const prevLiters = previousEntries.reduce((sum, e) => sum + e.liters, 0);
  const prevEconomy = prevLiters > 0 ? prevDistance / prevLiters : undefined;

  let trendDirection: FuelTrend['trendDirection'] = 'none';
  if (recentEconomy !== undefined && prevEconomy !== undefined) {
    const diff = recentEconomy - prevEconomy;
    const threshold = prevEconomy * 0.05; // 5% threshold
    if (diff > threshold) {
      trendDirection = 'improving';
    } else if (diff < -threshold) {
      trendDirection = 'worsening';
    } else {
      trendDirection = 'stable';
    }
  }

  return { economyValue: recentEconomy, trendDirection };
}
