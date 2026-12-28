import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Vehicle } from '../types';
import { getVehicleProvider } from '../services/providers/VehicleRepository';
import { FirestoreVehicleProvider } from '../services/providers/FirestoreVehicleProvider';
import { processVehicleSyncOutbox } from '../services/syncOutboxWorker';
import { VehicleData, VehicleUpdateData } from '../services/providers/types';

type VehicleSyncReadyEvent = CustomEvent<{ userId: string }>;

export function useVehicles() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [syncReadyUserId, setSyncReadyUserId] = useState<string | null>(null);
  const { user } = useAuth();

  // Authenticated Vehicle reads and writes always use Dexie. Firestore is a
  // one-way snapshot source and the outbox delivery target, never the UI CRUD path.
  const vehicleProvider = useMemo(() => getVehicleProvider(user, false), [user]);

  // Readiness belongs to the current AuthContext session, not merely its UID.
  // Reset before AppContent starts the next session's migration effect.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSyncReadyUserId(null);
  }, [user]);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    const handleSyncReady = (event: Event) => {
      const detail = (event as VehicleSyncReadyEvent).detail;
      if (detail?.userId === user.uid) setSyncReadyUserId(user.uid);
    };
    window.addEventListener('vehicle-sync-ready', handleSyncReady);
    return () => window.removeEventListener('vehicle-sync-ready', handleSyncReady);
  }, [user]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    const unsubscribe = vehicleProvider.getVehicles((updatedVehicles) => {
      setVehicles(updatedVehicles);
      setLoading(false);
    });
    return () => unsubscribe();
  }, [vehicleProvider]);

  const replayWhenOnline = useCallback(() => {
    if (!user || syncReadyUserId !== user.uid || !navigator.onLine) return;
    void processVehicleSyncOutbox(user.uid).catch((error) => {
      // Local writes are already durable. A later online event/startup retries delivery.
      console.error('Vehicle outbox replay failed:', error);
    });
  }, [user, syncReadyUserId]);

  // Replay directly from the browser event as well as the online-state effect.
  // This avoids depending on React observing an offline→online state transition
  // before a durable delete (or any other queued operation) can be delivered.
  useEffect(() => {
    if (!user || syncReadyUserId !== user.uid) return;
    const handleOnline = () => replayWhenOnline();
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user, syncReadyUserId, replayWhenOnline]);

  useEffect(() => {
    if (!user || syncReadyUserId !== user.uid || isOffline) return;

    // Keep the local cache current from owner-scoped Firestore snapshots.
    // materializeVehicleSnapshot preserves all non-acknowledged local intent.
    const cloudMirror = new FirestoreVehicleProvider(user.uid);
    const unsubscribe = cloudMirror.getVehicles(() => {});
    replayWhenOnline();
    return () => unsubscribe();
  }, [user, syncReadyUserId, isOffline, replayWhenOnline]);

  const addVehicle = async (vehicleData: VehicleData): Promise<string> => {
    const id = await vehicleProvider.addVehicle(vehicleData);
    replayWhenOnline();
    return id;
  };

  const updateVehicle = async (vehicleId: string, updates: VehicleUpdateData) => {
    await vehicleProvider.updateVehicle(vehicleId, updates);
    replayWhenOnline();
  };

  const deleteVehicle = async (vehicleId: string) => {
    await vehicleProvider.deleteVehicle(vehicleId);
    replayWhenOnline();
  };

  return {
    vehicles,
    loading,
    addVehicle,
    updateVehicle,
    deleteVehicle,
  };
}
