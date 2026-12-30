import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { AuthUser, Vehicle } from '../types';
import { getVehicleProvider } from '../services/providers/VehicleRepository';
import { FirestoreVehicleProvider } from '../services/providers/FirestoreVehicleProvider';
import { processAccountSyncOutbox } from '../services/syncOutboxWorker';
import { processReceiptPhotoJobs } from '../services/receiptPhotoWorker';
import { receiptPhotoJobsTable, syncOutboxTable } from '../services/localDb';
import { liveQuery } from 'dexie';
import { VehicleData, VehicleUpdateData } from '../services/providers/types';
import { subscribeToReceiptPhotoIntentChanges } from '../services/receiptPhotoIntentReconciliation';
import { getAuthSessionGeneration } from '../services/authSession';

type VehicleSyncReadyEvent = CustomEvent<{ userId: string }>;

// Sign-in readiness is session state, not an ephemeral event. Pages mounted
// after App's migration event must still observe the same ready account.
let readyUserSession: AuthUser | null = null;
export function markVehicleSyncReady(user: AuthUser): void { readyUserSession = user; }
export function isVehicleSyncReady(user: AuthUser): boolean { return readyUserSession === user; }
export function clearVehicleSyncReady(user?: AuthUser): void {
  if (!user || readyUserSession === user) readyUserSession = null;
}

let activeVehicleSyncRuntime: { userId: string; replay: () => void } | null = null;

export function useVehicles(options: { syncRuntime?: boolean } = {}) {
  const syncRuntime = options.syncRuntime === true;
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const { user } = useAuth();
  const [syncReadyUser, setSyncReadyUser] = useState<AuthUser | null>(() =>
    user && readyUserSession === user ? user : null,
  );

  // Authenticated Vehicle reads and writes always use Dexie. Firestore is a
  // one-way snapshot source and the outbox delivery target, never the UI CRUD path.
  const vehicleProvider = useMemo(() => getVehicleProvider(user, false), [user]);

  useEffect(() => {
    if (!syncRuntime) return;
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncRuntime]);

  useEffect(() => {
    if (!syncRuntime) return;
    if (!user) {
      clearVehicleSyncReady();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSyncReadyUser(null);
      return;
    }
    if (readyUserSession === user) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSyncReadyUser(user);
    }
  }, [user, syncRuntime]);

  useEffect(() => {
    if (!syncRuntime || !user) return;
    const handleSyncReady = (event: Event) => {
      const detail = (event as VehicleSyncReadyEvent).detail;
      if (detail?.userId === user.uid) {
        markVehicleSyncReady(user);
        setSyncReadyUser(user);
      }
    };
    window.addEventListener('vehicle-sync-ready', handleSyncReady);
    return () => window.removeEventListener('vehicle-sync-ready', handleSyncReady);
  }, [user, syncRuntime]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    const unsubscribe = vehicleProvider.getVehicles((updatedVehicles) => {
      setVehicles(updatedVehicles);
      setLoading(false);
    });
    return () => unsubscribe();
  }, [vehicleProvider]);

  const replayTimerRef = useRef<number | null>(null);
  const replayRunningRef = useRef(false);
  const replayRequestedRef = useRef(false);
  const replayGenerationRef = useRef(0);

  const replayWhenOnline = useCallback(() => {
    if (!syncRuntime) {
      if (user && activeVehicleSyncRuntime?.userId === user.uid) {
        activeVehicleSyncRuntime.replay();
      }
      return;
    }
    if (!user || syncReadyUser !== user || !navigator.onLine) return;
    if (replayRunningRef.current) {
      replayRequestedRef.current = true;
      return;
    }
    if (replayTimerRef.current !== null) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }

    replayRunningRef.current = true;
    const replayGeneration = replayGenerationRef.current;
    const replaySessionGeneration = getAuthSessionGeneration();
    void (async () => {
      let batchCount = 0;
      let lastBatchClaimed: number;
      let shouldDrainNextBatch: boolean;
      let lastPhotoBatchClaimed: number;
      let lastPhotoHasMoreReconciliation: boolean;
      let photoBatchCount = 0;
      let scheduleDelay: number | null = null;
      try {
        // Drain in bounded slices. A busy queue cannot monopolize the main
        // thread, but a queue larger than one batch still makes progress.
        do {
          replayRequestedRef.current = false;
          const result = await processAccountSyncOutbox(user.uid, 10, new Date(), replaySessionGeneration);
          lastBatchClaimed = result.claimed;
          batchCount += 1;
          shouldDrainNextBatch =
            result.claimed >= 10 &&
            batchCount < 5 &&
            result.stale === 0 &&
            result.ambiguous === 0;
        } while (shouldDrainNextBatch);

        // A replay loop must not start another worker after its AuthContext
        // session has been replaced, even when the UID is unchanged.
        if (replayGenerationRef.current !== replayGeneration ||
            getAuthSessionGeneration() !== replaySessionGeneration ||
            readyUserSession !== user) return;

        // Receipt photos use their own cloud-fenced queue. Run only after the
        // Maintenance Record outbox has had a chance to atomically publish its
        // Firestore intents; each invocation remains a bounded five-job batch.
        do {
          const photoResult = await processReceiptPhotoJobs(user.uid, 5, new Date(), replaySessionGeneration);
          lastPhotoBatchClaimed = photoResult.claimed;
          lastPhotoHasMoreReconciliation = photoResult.hasMoreReconciliation;
          photoBatchCount += 1;
        } while ((lastPhotoBatchClaimed >= 5 || lastPhotoHasMoreReconciliation) && photoBatchCount < 5);

        const [remaining, photoJobs] = await Promise.all([
          syncOutboxTable.where('userId').equals(user.uid).toArray(),
          receiptPhotoJobsTable.where('userId').equals(user.uid).toArray(),
        ]);
        const outboxWakeTimes = remaining.flatMap((entry) => {
          if (
            entry.status === 'pending' &&
            ['vehicle', 'reminderType', 'maintenanceRecord', 'inspectionChecklistState', 'inspectionLog', 'vehicleDocument', 'fuelRecord', 'part', 'oilChange'].includes(entry.entityType) &&
            entry.nextAttemptAt instanceof Date &&
            Number.isFinite(entry.nextAttemptAt.getTime()) &&
            entry.nextAttemptAt.getTime() > Date.now()
          ) return [entry.nextAttemptAt.getTime()];
          // Account-wide lease arbitration also needs a wake-up when an
          // out-of-scope entity lease expires; the next account pass will requeue it.
          if (
            entry.status === 'inFlight' &&
            entry.leaseExpiresAt instanceof Date &&
            Number.isFinite(entry.leaseExpiresAt.getTime()) &&
            entry.leaseExpiresAt.getTime() > Date.now()
          ) return [entry.leaseExpiresAt.getTime()];
          return [];
        });
        const photoWakeTimes = photoJobs.flatMap((job) => {
          if (job.status === 'pending' && job.nextAttemptAt instanceof Date &&
              Number.isFinite(job.nextAttemptAt.getTime()) && job.nextAttemptAt.getTime() > Date.now()) {
            return [job.nextAttemptAt.getTime()];
          }
          if (job.status === 'inFlight' && job.leaseExpiresAt instanceof Date &&
              Number.isFinite(job.leaseExpiresAt.getTime()) && job.leaseExpiresAt.getTime() > Date.now()) {
            return [job.leaseExpiresAt.getTime()];
          }
          return [];
        });
        const wakeTimes = [...outboxWakeTimes, ...photoWakeTimes];
        const nextWakeAt = wakeTimes.length > 0 ? Math.min(...wakeTimes) : null;

        if ((batchCount >= 5 && lastBatchClaimed >= 10) ||
            (photoBatchCount >= 5 && (lastPhotoBatchClaimed >= 5 || lastPhotoHasMoreReconciliation))) {
          scheduleDelay = 0;
        } else if (replayRequestedRef.current) {
          scheduleDelay = 0;
        } else if (nextWakeAt !== null) {
          scheduleDelay = Math.max(0, nextWakeAt - Date.now() + 25);
        }
      } catch (error) {
        // Local writes are already durable. Retry transient runtime failures
        // even when the browser does not emit another online transition.
        scheduleDelay = 30_000;
        console.error('Account sync replay failed:', error);
      } finally {
        if (replayGenerationRef.current === replayGeneration &&
            getAuthSessionGeneration() === replaySessionGeneration &&
            readyUserSession === user) {
          replayRunningRef.current = false;
          if (scheduleDelay !== null && user && navigator.onLine) {
            replayTimerRef.current = window.setTimeout(() => {
              replayTimerRef.current = null;
              const currentRuntime = activeVehicleSyncRuntime;
              if (currentRuntime?.userId === user.uid) currentRuntime.replay();
            }, scheduleDelay);
          }
        }
      }
    })();
  }, [user, syncReadyUser, syncRuntime]);

  useEffect(() => {
    if (!syncRuntime || !user) return;
    const runtime = { userId: user.uid, replay: replayWhenOnline };
    activeVehicleSyncRuntime = runtime;
    return () => {
      if (activeVehicleSyncRuntime === runtime) activeVehicleSyncRuntime = null;
    };
  }, [syncRuntime, user, replayWhenOnline]);

  useEffect(() => {
    if (!syncRuntime) return;
    replayGenerationRef.current += 1;
    replayRunningRef.current = false;
    replayRequestedRef.current = false;
    if (replayTimerRef.current !== null) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    return () => {
      replayGenerationRef.current += 1;
      replayRunningRef.current = false;
      replayRequestedRef.current = false;
      if (replayTimerRef.current !== null) {
        window.clearTimeout(replayTimerRef.current);
        replayTimerRef.current = null;
      }
    };
  }, [user, syncRuntime]);

  // Watch the durable outbox rather than relying on the page instance that
  // performed a mutation. The App-level hook remains mounted while pages come
  // and go, so every local write wakes the same replay path.
  useEffect(() => {
    if (!syncRuntime || !user || syncReadyUser !== user) return;
    let initialized = false;
    let previousPendingIds = new Set<string>();
    const subscription = liveQuery(() =>
      syncOutboxTable.where('[userId+status]').equals([user.uid, 'pending'])
        .filter((entry) => ['vehicle', 'reminderType', 'maintenanceRecord', 'inspectionChecklistState', 'inspectionLog', 'vehicleDocument', 'fuelRecord', 'part', 'oilChange'].includes(entry.entityType)).toArray(),
    ).subscribe({
      next: (pendingEntries) => {
        if (!initialized) {
          initialized = true;
          previousPendingIds = new Set(pendingEntries.map((entry) => entry.operationId));
          return;
        }
        const now = Date.now();
        const hasNewDueOperation = pendingEntries.some((entry) =>
          !previousPendingIds.has(entry.operationId) &&
          (!(entry.nextAttemptAt instanceof Date) || entry.nextAttemptAt.getTime() <= now),
        );
        previousPendingIds = new Set(pendingEntries.map((entry) => entry.operationId));
        if (hasNewDueOperation) replayWhenOnline();
      },
      error: (error) => console.error('Unable to observe Vehicle outbox:', error),
    });
    return () => subscription.unsubscribe();
  }, [user, syncReadyUser, replayWhenOnline, syncRuntime]);

  // Receipt-photo work is independently durable and may remain after its
  // Maintenance Record outbox entry has already been acknowledged.
  useEffect(() => {
    if (!syncRuntime || !user || syncReadyUser !== user) return;
    let initialized = false;
    let previousPendingIds = new Set<string>();
    const subscription = liveQuery(() =>
      receiptPhotoJobsTable.where('userId').equals(user.uid).toArray()
        .then((jobs) => jobs.filter((job) => job.status === 'pending')),
    ).subscribe({
      next: (pendingJobs) => {
        if (!initialized) {
          initialized = true;
          previousPendingIds = new Set(pendingJobs.map((job) => job.jobId));
          return;
        }
        const now = Date.now();
        const hasNewDueJob = pendingJobs.some((job) =>
          !previousPendingIds.has(job.jobId) &&
          (!(job.nextAttemptAt instanceof Date) || job.nextAttemptAt.getTime() <= now),
        );
        previousPendingIds = new Set(pendingJobs.map((job) => job.jobId));
        if (hasNewDueJob) replayWhenOnline();
      },
      error: (error) => console.error('Unable to observe receipt photo jobs:', error),
    });
    return () => subscription.unsubscribe();
  }, [user, syncReadyUser, replayWhenOnline, syncRuntime]);


  // Wake an online tab when another device publishes or completes a cloud intent.
  // The subscription filters out inFlight lease churn; this layer coalesces bursts.
  useEffect(() => {
    if (!syncRuntime || !user || syncReadyUser !== user) return;
    let wakeTimer: number | null = null;
    const unsubscribe = subscribeToReceiptPhotoIntentChanges(
      user.uid,
      () => {
        if (!navigator.onLine || wakeTimer !== null) return;
        wakeTimer = window.setTimeout(() => {
          wakeTimer = null;
          replayWhenOnline();
        }, 250);
      },
      (error) => console.error('Unable to observe cloud receipt photo intents:', error),
    );
    return () => {
      unsubscribe();
      if (wakeTimer !== null) window.clearTimeout(wakeTimer);
    };
  }, [user, syncReadyUser, replayWhenOnline, syncRuntime]);

  // Replay directly from the browser event as well as the online-state effect.
  // This avoids depending on React observing an offline→online state transition
  // before a durable delete (or any other queued operation) can be delivered.
  // Reconcile cloud terminal photo intents on every ready account session,
  // even when no local pending row remains to wake the observer (e.g. a tab
  // closed after cloud delete acknowledgement but before blob cleanup).
  useEffect(() => {
    if (!syncRuntime || !user || syncReadyUser !== user) return;
    replayWhenOnline();
  }, [user, syncReadyUser, replayWhenOnline, syncRuntime]);

  useEffect(() => {
    if (!syncRuntime || !user || syncReadyUser !== user) return;
    const handleOnline = () => replayWhenOnline();
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user, syncReadyUser, replayWhenOnline, syncRuntime]);

  useEffect(() => {
    if (!syncRuntime || !user || syncReadyUser !== user || isOffline) return;

    // Keep the local cache current from owner-scoped Firestore snapshots.
    // materializeVehicleSnapshot preserves all non-acknowledged local intent.
    const cloudMirror = new FirestoreVehicleProvider(user.uid);
    const unsubscribe = cloudMirror.getVehicles(() => {});
    return () => unsubscribe();
  }, [user, syncReadyUser, isOffline, replayWhenOnline, syncRuntime]);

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
