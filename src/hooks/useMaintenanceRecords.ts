import { useState, useEffect, useMemo } from 'react';
import { MaintenanceRecord } from '../types';
import { useAuth } from '../contexts/AuthContext';
import {
  getMaintenanceRecordProvider,
  MaintenanceRecordRepository,
} from '../services/providers/MaintenanceRecordRepository';
import { MaintenanceRecordData, MaintenanceRecordUpdateData } from '../services/providers/types';
import { FirestoreMaintenanceRecordProvider } from '../services/providers/FirestoreMaintenanceRecordProvider';

export function useMaintenanceRecords(vehicleId?: string, reminderTypeId?: string) {
  const [maintenanceRecords, setMaintenanceRecords] = useState<MaintenanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();
  const provider = useMemo(() => getMaintenanceRecordProvider(user, false), [user]);
  const repository = useMemo(() => new MaintenanceRecordRepository(provider), [provider]);

  // Adjust loading state during render if dependencies change
  const [prevDeps, setPrevDeps] = useState({ repository, vehicleId, reminderTypeId });
  if (
    repository !== prevDeps.repository ||
    vehicleId !== prevDeps.vehicleId ||
    reminderTypeId !== prevDeps.reminderTypeId
  ) {
    setPrevDeps({ repository, vehicleId, reminderTypeId });
    setLoading(true);
  }

  // Firestore is a one-way snapshot source. The provider materializes snapshots
  // into Dexie; all UI reads and mutations continue through the local provider.
  useEffect(() => {
    if (!user) return;
    const cloudMirror = new FirestoreMaintenanceRecordProvider(user.uid);
    // Mirror every Reminder Type for this Vehicle. A record that changes its
    // Reminder Type must still reach Dexie so the old filtered local query drops it.
    return cloudMirror.getMaintenanceRecords(() => {}, vehicleId, undefined, true);
  }, [user, vehicleId, reminderTypeId]);

  useEffect(() => {
    const unsubscribe = repository.subscribe(
      (records) => {
        setMaintenanceRecords(records);
        setLoading(false);
      },
      vehicleId,
      reminderTypeId,
    );

    return () => unsubscribe();
  }, [repository, vehicleId, reminderTypeId]);

  const addMaintenanceRecord = async (data: MaintenanceRecordData) => {
    await repository.add(data);
  };

  const updateMaintenanceRecord = async (id: string, updates: MaintenanceRecordUpdateData) => {
    await repository.update(id, updates);
  };

  const deleteMaintenanceRecord = async (id: string) => {
    await repository.delete(id);
  };

  const getLastMaintenanceRecord = async (
    vehicleId: string,
    reminderTypeId: string,
  ): Promise<MaintenanceRecord | null> => {
    return repository.getLastRecord(vehicleId, reminderTypeId);
  };

  return {
    maintenanceRecords,
    loading,
    addMaintenanceRecord,
    updateMaintenanceRecord,
    deleteMaintenanceRecord,
    getLastMaintenanceRecord,
  };
}
