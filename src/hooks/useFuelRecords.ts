import { withIndexedDbMutationLock } from '../services/indexedDbCoordination';
import { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../contexts/AuthContext';
import { fuelRecordsTable, LocalFuelRecord } from '../services/localDb';
import { FuelRecord } from '../types';

export type FuelRecordData = Omit<FuelRecord, 'id' | 'userId' | 'createdAt'>;

const toFuelRecord = (record: LocalFuelRecord): FuelRecord => ({
  ...record,
  userId: record.userId ?? 'local',
});

export function useFuelRecords(vehicleId?: string) {
  const { user } = useAuth();
  const userId = user?.uid ?? 'local';
  const [fuelRecords, setFuelRecords] = useState<FuelRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const subscription = liveQuery(async () => {
      const records = await fuelRecordsTable.where('userId').equals(userId).toArray();
      const scopedRecords = vehicleId
        ? records.filter((record) => record.vehicleId === vehicleId)
        : records;

      return scopedRecords
        .map(toFuelRecord)
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }).subscribe({
      next: (records) => {
        setFuelRecords(records);
        setLoading(false);
      },
      error: (error) => {
        console.error('Error observing fuel records:', error);
        setLoading(false);
      },
    });

    return () => subscription.unsubscribe();
  }, [vehicleId, userId]);

  const actions = useMemo(
    () => ({
      addFuelRecord: async (data: FuelRecordData) => {
        await withIndexedDbMutationLock(() => fuelRecordsTable.add({
          ...data,
          id: crypto.randomUUID(),
          userId,
          createdAt: new Date(),
        }));
      },
      deleteFuelRecord: async (id: string) => {
        await withIndexedDbMutationLock(async () => {
          const existing = await fuelRecordsTable.get(id);
          if (existing?.userId === userId) {
            await fuelRecordsTable.delete(id);
          }
        });
      },
    }),
    [userId],
  );

  return {
    fuelRecords,
    loading,
    ...actions,
  };
}
