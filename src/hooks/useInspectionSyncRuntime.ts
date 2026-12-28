import { useEffect, useState } from 'react';
import { AuthUser } from '../types';
import { subscribeInspectionSnapshots } from '../services/inspectionSnapshotSync';
import { isVehicleSyncReady } from './useVehicles';

type VehicleSyncReadyEvent = CustomEvent<{ userId: string }>;

/** Keeps cloud-to-Dexie Inspection reconciliation alive across page navigation. */
export function useInspectionSyncRuntime(user: AuthUser | null): void {
  const [readyUser, setReadyUser] = useState<AuthUser | null>(() =>
    user && isVehicleSyncReady(user) ? user : null,
  );

  useEffect(() => {
    if (!user) return;
    const handleSyncReady = (event: Event) => {
      const detail = (event as VehicleSyncReadyEvent).detail;
      if (detail?.userId === user.uid && isVehicleSyncReady(user)) setReadyUser(user);
    };
    window.addEventListener('vehicle-sync-ready', handleSyncReady);
    return () => window.removeEventListener('vehicle-sync-ready', handleSyncReady);
  }, [user]);

  useEffect(() => {
    if (!user || readyUser !== user) return;
    return subscribeInspectionSnapshots(user.uid);
  }, [user, readyUser]);
}
