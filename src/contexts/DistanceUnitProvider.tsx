import { useState, useEffect, useRef, ReactNode } from 'react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../services/firebase';
import { useAuth } from './AuthContext';
import { DistanceUnitContext } from './DistanceUnitContext';
import type { DistanceUnit } from '../utils/distance';

const STORAGE_KEY = 'xe.distanceUnit';
const DEFAULT_UNIT: DistanceUnit = 'km';

function isValidUnit(value: unknown): value is DistanceUnit {
  return value === 'km' || value === 'mi';
}

export function DistanceUnitProvider({ children }: { children: ReactNode }) {
  const { user, profile, profileStatus } = useAuth();
  const profileUnit = profileStatus === 'ready' ? profile?.distanceUnit : undefined;

  const [distanceUnit, setDistanceUnitState] = useState<DistanceUnit>(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isValidUnit(saved) ? saved : DEFAULT_UNIT;
  });

  const latestUnitRef = useRef(distanceUnit);

  const [prevUserUnit, setPrevUserUnit] = useState<string | null>(null);
  if (profileUnit && profileUnit !== prevUserUnit) {
    setPrevUserUnit(profileUnit);
    if (isValidUnit(profileUnit) && profileUnit !== distanceUnit) {
      setDistanceUnitState(profileUnit);
    }
  }

  useEffect(() => {
    latestUnitRef.current = distanceUnit;
    localStorage.setItem(STORAGE_KEY, distanceUnit);
  }, [distanceUnit]);

  const setDistanceUnit = async (newUnit: DistanceUnit) => {
    const previousUnit = distanceUnit;
    latestUnitRef.current = newUnit;
    setDistanceUnitState(newUnit);

    if (user?.uid) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          distanceUnit: newUnit,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        if (latestUnitRef.current === newUnit) {
          setDistanceUnitState(previousUnit);
          localStorage.setItem(STORAGE_KEY, previousUnit);
          latestUnitRef.current = previousUnit;
        }
        console.error('Failed to save distance unit preference:', error);
      }
    }
  };

  return (
    <DistanceUnitContext.Provider value={{ distanceUnit, setDistanceUnit }}>
      {children}
    </DistanceUnitContext.Provider>
  );
}
