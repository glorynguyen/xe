import { Vehicle } from '../types';

export type DashboardSortOption = 'urgency' | 'name-asc' | 'year-desc' | 'odometer-desc';

export interface DashboardVehicleSortEntry {
  vehicle: Vehicle;
  urgencyScore: number;
  estimatedOdometer: number;
}

export const DASHBOARD_SORT_OPTIONS: DashboardSortOption[] = [
  'urgency',
  'name-asc',
  'year-desc',
  'odometer-desc',
];

export const isDashboardSortOption = (value: unknown): value is DashboardSortOption =>
  typeof value === 'string' && DASHBOARD_SORT_OPTIONS.includes(value as DashboardSortOption);

const compareByOriginalOrder = (
  a: DashboardVehicleSortEntry & { originalIndex: number },
  b: DashboardVehicleSortEntry & { originalIndex: number }
) => a.originalIndex - b.originalIndex;

export const sortDashboardVehicles = (
  entries: DashboardVehicleSortEntry[],
  sortBy: DashboardSortOption
): DashboardVehicleSortEntry[] => {
  return entries
    .map((entry, originalIndex) => ({ ...entry, originalIndex }))
    .sort((a, b) => {
      if (sortBy === 'name-asc') {
        const nameCompare = a.vehicle.nickname.localeCompare(b.vehicle.nickname, undefined, {
          numeric: true,
          sensitivity: 'base',
        });
        return nameCompare || compareByOriginalOrder(a, b);
      }

      if (sortBy === 'year-desc') {
        const aYear = a.vehicle.year ?? Number.NEGATIVE_INFINITY;
        const bYear = b.vehicle.year ?? Number.NEGATIVE_INFINITY;
        return (bYear - aYear) || compareByOriginalOrder(a, b);
      }

      if (sortBy === 'odometer-desc') {
        return (b.estimatedOdometer - a.estimatedOdometer) || compareByOriginalOrder(a, b);
      }

      return (a.urgencyScore - b.urgencyScore) || compareByOriginalOrder(a, b);
    })
    .map(({ originalIndex: _originalIndex, ...entry }) => entry);
};
