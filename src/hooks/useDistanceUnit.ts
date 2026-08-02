import { useContext } from 'react';
import { DistanceUnitContext } from '../contexts/DistanceUnitContext';

export function useDistanceUnit() {
  const context = useContext(DistanceUnitContext);
  if (!context) {
    throw new Error('useDistanceUnit must be used within a DistanceUnitProvider');
  }
  return context;
}
