import { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../contexts/AuthContext';
import { partsTable, type LocalPart } from '../services/localDb';
import { IndexedDBPartProvider, type PartData, type PartUpdateData } from '../services/providers/IndexedDBPartProvider';
import type { Part } from '../types';

export type { PartData, PartUpdateData };

const toPart = (record: LocalPart): Part => {
  const { syncRevision: _syncRevision, ...part } = record;
  void _syncRevision;
  return { ...part, userId: record.userId ?? 'local' };
};

export function useParts(vehicleId?: string) {
  const { user } = useAuth();
  const userId = user?.uid ?? 'local';
  const provider = useMemo(() => new IndexedDBPartProvider(userId), [userId]);
  const [parts, setParts] = useState<Part[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const subscription = liveQuery(async () => {
      const records = (await partsTable.toArray())
        .filter((part) => (part.userId ?? 'local') === userId);
      const scopedRecords = vehicleId
        ? records.filter((part) => part.vehicleId === vehicleId)
        : records;

      return scopedRecords
        .map(toPart)
        .sort(
          (a, b) => a.name.localeCompare(b.name) || b.updatedAt.getTime() - a.updatedAt.getTime(),
        );
    }).subscribe({
      next: (updatedParts) => {
        setParts(updatedParts);
        setLoading(false);
      },
      error: (error) => {
        console.error('Error observing parts inventory:', error);
        setLoading(false);
      },
    });

    return () => subscription.unsubscribe();
  }, [vehicleId, userId]);

  const actions = useMemo(
    () => ({
      addPart: async (data: PartData) => {
        await provider.addPart(data);
      },
      updatePart: async (id: string, updates: PartUpdateData) => {
        await provider.updatePart(id, updates);
      },
      adjustPartQuantity: async (id: string, delta: number) => {
        await provider.adjustPartQuantity(id, delta);
      },
      deletePart: async (id: string) => {
        await provider.deletePart(id);
      },
    }),
    [provider],
  );

  return {
    parts,
    loading,
    ...actions,
  };
}
