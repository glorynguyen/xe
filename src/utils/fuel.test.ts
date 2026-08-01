import { describe, expect, test } from 'vitest';
import { FuelRecord } from '../types';
import {
  buildFuelEntries,
  formatFuelEfficiency,
  summarizeFuelRecords,
  getRecentFuelTrend,
} from './fuel';

const record = (overrides: Partial<FuelRecord>): FuelRecord => ({
  id: 'fuel',
  vehicleId: 'v1',
  userId: 'u1',
  date: new Date('2024-01-01'),
  odometer: 1000,
  liters: 20,
  fullTank: true,
  createdAt: new Date('2024-01-01'),
  ...overrides,
});

describe('fuel utilities', () => {
  test('sorts records and calculates distance, efficiency, and cost per km', () => {
    const entries = buildFuelEntries([
      record({ id: 'r2', date: new Date('2024-02-01'), odometer: 1450, liters: 30, totalCost: 60 }),
      record({ id: 'r1', date: new Date('2024-01-01'), odometer: 1000, liters: 25, totalCost: 50 }),
    ]);

    expect(entries.map((entry) => entry.id)).toEqual(['r1', 'r2']);
    expect(entries[0].distanceSinceLast).toBeUndefined();
    expect(entries[1].distanceSinceLast).toBe(450);
    expect(entries[1].kmPerLiter).toBe(15);
    expect(entries[1].costPerKm).toBeCloseTo(0.1333, 4);
  });

  test('summarizes fuel records with weighted average efficiency', () => {
    const summary = summarizeFuelRecords([
      record({ id: 'r1', odometer: 1000, liters: 20, totalCost: 40 }),
      record({ id: 'r2', odometer: 1300, liters: 25, totalCost: 50 }),
      record({ id: 'r3', odometer: 1600, liters: 30, totalCost: 60, fullTank: false }),
      record({ id: 'r4', odometer: 1900, liters: 20 }),
    ]);

    expect(summary.fillUpCount).toBe(4);
    expect(summary.totalLiters).toBe(95);
    expect(summary.totalCost).toBe(150);
    expect(summary.totalDistance).toBe(600);
    expect(summary.averageKmPerLiter).toBeCloseTo(13.3333, 4);
    expect(summary.lastOdometer).toBe(1900);
  });

  test('formats unavailable efficiency clearly', () => {
    expect(formatFuelEfficiency()).toBe('Not enough data');
    expect(formatFuelEfficiency(12.345)).toBe('12.3 km/L');
  });

  test('calculates recent fuel trend', () => {
    expect(getRecentFuelTrend([])).toEqual({ economyValue: undefined, trendDirection: 'none' });

    const records = [
      record({ id: 'r1', odometer: 1000, liters: 20 }),
      record({ id: 'r2', odometer: 1300, liters: 25 }), // 12 km/L
      record({ id: 'r3', odometer: 1600, liters: 20 }), // 15 km/L, improving vs 12
    ];

    const trend = getRecentFuelTrend(records);
    expect(trend.economyValue).toBe(15);
    expect(trend.trendDirection).toBe('improving');
  });
});
