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
  const [fuelRecords, setFuelRecords] = useState<FuelRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const subscription = liveQuery(async () => {
      const records = vehicleId
        ? await fuelRecordsTable.where('vehicleId').equals(vehicleId).toArray()
        : await fuelRecordsTable.toArray();

      return records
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
  }, [vehicleId]);

  const userId = user?.uid ?? 'local';

  const actions = useMemo(
    () => ({
      addFuelRecord: async (data: FuelRecordData) => {
        await fuelRecordsTable.add({
          ...data,
          id: crypto.randomUUID(),
          userId,
          createdAt: new Date(),
        });
      },
      deleteFuelRecord: async (id: string) => {
        await fuelRecordsTable.delete(id);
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
