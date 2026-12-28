import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../contexts/AuthContext';
import { vehiclesTable } from '../services/localDb';
import { FirestoreInspectionProvider } from '../services/providers/FirestoreInspectionProvider';

/**
 * App-owned cloud mirror for Inspection. UI subscriptions remain Dexie-only;
 * this runtime observes cloud changes for every account-owned local Vehicle.
 */
export function useInspectionSyncRuntime(): void {
  const { user } = useAuth();
  const [readySession, setReadySession] = useState<typeof user>(null);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    if (!user) return;
    const handleReady = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: string }>).detail;
      if (detail?.userId === user.uid) setReadySession(user);
    };
    window.addEventListener('vehicle-sync-ready', handleReady);
    return () => window.removeEventListener('vehicle-sync-ready', handleReady);
  }, [user]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!user || readySession !== user || !isOnline) return;
    let cancelled = false;
    const provider = new FirestoreInspectionProvider(user.uid);
    const unsubscribeLogs = provider.getInspectionLogs(() => {});
    const subscriptions = new Map<number, () => void>();

    const vehicleSubscription = liveQuery(() =>
      vehiclesTable.where('userId').equals(user.uid).toArray(),
    ).subscribe({
      next: (vehicles) => {
        if (cancelled) return;
        const currentIds = new Set(vehicles
          .map((vehicle) => vehicle.id)
          .filter((id): id is number => typeof id === 'number'));
        for (const [id, unsubscribe] of subscriptions) {
          if (!currentIds.has(id)) {
            unsubscribe();
            subscriptions.delete(id);
          }
        }
        for (const vehicle of vehicles) {
          if (typeof vehicle.id !== 'number' || subscriptions.has(vehicle.id)) continue;
          subscriptions.set(
            vehicle.id,
            provider.getChecklistState(String(vehicle.id), () => {}),
          );
        }
      },
      error: (error) => console.error('Unable to observe local Vehicles for Inspection sync:', error),
    });

    return () => {
      cancelled = true;
      vehicleSubscription.unsubscribe();
      unsubscribeLogs();
      for (const unsubscribe of subscriptions.values()) unsubscribe();
      subscriptions.clear();
    };
  }, [user, readySession, isOnline]);
}
