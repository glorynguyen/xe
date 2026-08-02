import { useCallback } from 'react';
import { useDistanceUnit } from './useDistanceUnit';
import {
  formatDistance as formatDistanceFn,
  distanceLabel as distanceLabelFn,
  toStorageUnit as toStorageFn,
  toDisplayUnit as toDisplayFn,
  formatFuelEfficiencyWithUnit,
} from '../utils/distance';

export function useFormatDistance() {
  const { distanceUnit } = useDistanceUnit();

  const formatDistance = useCallback(
    (km: number) => formatDistanceFn(km, distanceUnit),
    [distanceUnit],
  );

  const label = distanceLabelFn(distanceUnit);

  const toStorage = useCallback(
    (value: number) => toStorageFn(value, distanceUnit),
    [distanceUnit],
  );

  const toDisplay = useCallback((km: number) => toDisplayFn(km, distanceUnit), [distanceUnit]);

  const formatEfficiency = useCallback(
    (value?: number) => formatFuelEfficiencyWithUnit(value, distanceUnit),
    [distanceUnit],
  );

  return {
    formatDistance,
    distanceLabel: label,
    distanceUnit,
    toStorage,
    toDisplay,
    formatEfficiency,
  };
}
