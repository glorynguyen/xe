import { createContext } from 'react';
import type { DistanceUnit } from '../utils/distance';

interface DistanceUnitContextType {
  distanceUnit: DistanceUnit;
  setDistanceUnit: (unit: DistanceUnit) => void;
}

export const DistanceUnitContext = createContext<DistanceUnitContextType | undefined>(undefined);
