import { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../contexts/AuthContext';
import { fuelRecordsTable, type LocalFuelRecord } from '../services/localDb';
import { IndexedDBFuelRecordProvider, type FuelRecordData } from '../services/providers/IndexedDBFuelRecordProvider';
import type { FuelRecord } from '../types';

export type { FuelRecordData };

const toFuelRecord = (record: LocalFuelRecord): FuelRecord => ({
  ...record,
  userId: record.userId ?? 'local',
});

export function useFuelRecords(vehicleId?: string) {
  const { user } = useAuth();
  const userId = user?.uid ?? 'local';
  const provider = useMemo(() => new IndexedDBFuelRecordProvider(userId), [userId]);
  const [fuelRecords, setFuelRecords] = useState<FuelRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const subscription = liveQuery(async () => {
      const records = (await fuelRecordsTable.toArray())
        .filter((record) => (record.userId ?? 'local') === userId);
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
        await provider.addFuelRecord(data);
      },
      deleteFuelRecord: async (id: string) => {
        await provider.deleteFuelRecord(id);
      },
    }),
    [provider],
  );

  return {
    fuelRecords,
    loading,
    ...actions,
  };
}
