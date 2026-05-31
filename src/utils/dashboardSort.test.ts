import { describe, expect, test } from 'vitest';
import {
  sortDashboardVehicles,
  isDashboardSortOption,
  DashboardVehicleSortEntry,
} from './dashboardSort';
import { Vehicle } from '../types';

const vehicle = (id: string, nickname: string, year?: number): Vehicle => ({
  id,
  userId: 'user-1',
  nickname,
  year,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
});

const entry = (
  id: string,
  nickname: string,
  urgencyScore: number,
  estimatedOdometer: number,
  year?: number,
): DashboardVehicleSortEntry => ({
  vehicle: vehicle(id, nickname, year),
  urgencyScore,
  estimatedOdometer,
});

const nicknames = (entries: DashboardVehicleSortEntry[]) =>
  entries.map((item) => item.vehicle.nickname);

describe('dashboardSort', () => {
  test('validates supported sort options', () => {
    expect(isDashboardSortOption('urgency')).toBe(true);
    expect(isDashboardSortOption('name-asc')).toBe(true);
    expect(isDashboardSortOption('year-desc')).toBe(true);
    expect(isDashboardSortOption('odometer-desc')).toBe(true);
    expect(isDashboardSortOption('nickname')).toBe(false);
    expect(isDashboardSortOption(undefined)).toBe(false);
  });

  test('sorts by urgency while keeping original order for equal scores', () => {
    const entries = [
      entry('a', 'Alpha', Infinity, 2000),
      entry('b', 'Bravo', -4, 1000),
      entry('c', 'Charlie', Infinity, 500),
    ];

    expect(nicknames(sortDashboardVehicles(entries, 'urgency'))).toEqual([
      'Bravo',
      'Alpha',
      'Charlie',
    ]);
  });

  test('sorts by vehicle name using numeric, case-insensitive comparison', () => {
    const entries = [
      entry('b', 'car 10', 0, 0),
      entry('a', 'Car 2', 0, 0),
      entry('c', 'alpha', 0, 0),
    ];

    expect(nicknames(sortDashboardVehicles(entries, 'name-asc'))).toEqual([
      'alpha',
      'Car 2',
      'car 10',
    ]);
  });

  test('sorts newest model years first and leaves unknown years last', () => {
    const entries = [
      entry('unknown', 'Unknown', 0, 0),
      entry('old', 'Old', 0, 0, 2008),
      entry('new', 'New', 0, 0, 2024),
    ];

    expect(nicknames(sortDashboardVehicles(entries, 'year-desc'))).toEqual([
      'New',
      'Old',
      'Unknown',
    ]);
  });

  test('sorts by estimated odometer from highest to lowest', () => {
    const entries = [
      entry('low', 'Low', 0, 12000),
      entry('high', 'High', 0, 98500),
      entry('mid', 'Mid', 0, 40000),
    ];

    expect(nicknames(sortDashboardVehicles(entries, 'odometer-desc'))).toEqual([
      'High',
      'Mid',
      'Low',
    ]);
  });
});
