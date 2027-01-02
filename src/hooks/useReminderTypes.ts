import { useState, useEffect, useMemo } from 'react';
import { ReminderType } from '../types';
import { useAuth } from '../contexts/AuthContext';
import {
  getReminderTypeProvider,
  getReminderTypeSnapshotProvider,
  ReminderTypeRepository,
} from '../services/providers/ReminderTypeRepository';

export function useReminderTypes(vehicleId?: string) {
  const [reminderTypes, setReminderTypes] = useState<ReminderType[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();

  const provider = useMemo(() => getReminderTypeProvider(user), [user]);
  const snapshotProvider = useMemo(() => getReminderTypeSnapshotProvider(user), [user]);
  const repository = useMemo(
    () => new ReminderTypeRepository(provider, snapshotProvider),
    [provider, snapshotProvider],
  );

  useEffect(() => {
    const unsubscribe = repository.subscribe((types) => {
      setReminderTypes(types);
      setLoading(false);
    }, vehicleId);

    return () => unsubscribe();
  }, [repository, vehicleId]);

  const createCustomType = async (
    name: string,
    icon: string,
    options?: { km?: number; days?: number; vehicleId?: string },
  ) => repository.createCustomType(name, icon, options);

  const updateReminderType = async (id: string, updates: Partial<ReminderType>) => {
    await repository.update(id, updates);
  };

  const deleteReminderType = async (id: string) => {
    await repository.delete(id);
  };

  return {
    reminderTypes,
    loading,
    createCustomType,
    updateReminderType,
    deleteReminderType,
  };
}
