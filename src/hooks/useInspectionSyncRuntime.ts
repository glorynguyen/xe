import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { syncIdentityMapTable } from '../services/localDb';
import { AuthUser } from '../types';
import { subscribeInspectionSnapshots } from '../services/inspectionSnapshotSync';
import { subscribeVehicleDocumentSnapshots } from '../services/vehicleDocumentSnapshotSync';
import { subscribeFuelRecordSnapshots } from '../services/fuelRecordSnapshotSync';
import { subscribePartSnapshots } from '../services/partSnapshotSync';
import { subscribeOilChangeSnapshots } from '../services/oilChangeSnapshotSync';
import { isVehicleSyncReady } from './useVehicles';

type VehicleSyncReadyEvent = CustomEvent<{ userId: string }>;

/** Keeps cloud-to-Dexie Inspection reconciliation alive across page navigation. */
export function useInspectionSyncRuntime(user: AuthUser | null): void {
  const [readyUser, setReadyUser] = useState<AuthUser | null>(() =>
    user && isVehicleSyncReady(user) ? user : null,
  );
  const [vehicleIdentityKey, setVehicleIdentityKey] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);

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
    if (!user || readyUser !== user) return;
    const subscription = liveQuery(() =>
      syncIdentityMapTable.where('userId').equals(user.uid).toArray()
        .then((entries) => entries
          .filter((entry) => entry.entityType === 'vehicle')
          .map((entry) => `${entry.localId}:${entry.remoteId}`)
          .sort()
          .join('|')),
    ).subscribe({
      next: setVehicleIdentityKey,
      error: (error) => console.error('Unable to observe Vehicle identities for Inspection sync:', error),
    });
    return () => subscription.unsubscribe();
  }, [user, readyUser]);

  useEffect(() => {
    if (!user || readyUser !== user || vehicleIdentityKey === null || !isOnline) return;
    // Recreate the server listeners when the account's Vehicle identity map
    // changes. The new server snapshots retry any Inspection docs previously
    // skipped because their parent Vehicle had not materialized yet.
    const stopInspection = subscribeInspectionSnapshots(user.uid);
    const stopVehicleDocuments = subscribeVehicleDocumentSnapshots(user.uid);
    const stopFuelRecords = subscribeFuelRecordSnapshots(user.uid);
    const stopParts = subscribePartSnapshots(user.uid);
    const stopOilChanges = subscribeOilChangeSnapshots(user.uid);
    return () => {
      stopInspection();
      stopVehicleDocuments();
      stopFuelRecords();
      stopParts();
      stopOilChanges();
    };
  }, [user, readyUser, vehicleIdentityKey, isOnline]);
}
