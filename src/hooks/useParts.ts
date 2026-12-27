import { withIndexedDbMutationLock } from '../services/indexedDbCoordination';
import { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../contexts/AuthContext';
import { LocalPart, partsTable } from '../services/localDb';
import { Part } from '../types';

export type PartData = Omit<Part, 'id' | 'userId' | 'createdAt' | 'updatedAt'>;
export type PartUpdateData = Partial<PartData>;

const toPart = (part: LocalPart): Part => ({
  ...part,
  userId: part.userId ?? 'local',
});

export function useParts(vehicleId?: string) {
  const { user } = useAuth();
  const userId = user?.uid ?? 'local';
  const [parts, setParts] = useState<Part[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const subscription = liveQuery(async () => {
      const records = await partsTable.where('userId').equals(userId).toArray();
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
        const now = new Date();
        await withIndexedDbMutationLock(() => partsTable.add({
          ...data,
          id: crypto.randomUUID(),
          userId,
          createdAt: now,
          updatedAt: now,
        }));
      },
      updatePart: async (id: string, updates: PartUpdateData) => {
        await withIndexedDbMutationLock(async () => {
          const existing = await partsTable.get(id);
          if (existing?.userId !== userId) return;
          await partsTable.update(id, {
            ...updates,
            updatedAt: new Date(),
          });
        });
      },
      adjustPartQuantity: async (id: string, delta: number) => {
        await withIndexedDbMutationLock(async () => {
          const existing = await partsTable.get(id);
          if (existing?.userId !== userId) return;
          await partsTable.update(id, {
            quantity: Math.max(0, existing.quantity + delta),
            updatedAt: new Date(),
          });
        });
      },
      deletePart: async (id: string) => {
        await withIndexedDbMutationLock(async () => {
          const existing = await partsTable.get(id);
          if (existing?.userId === userId) {
            await partsTable.delete(id);
          }
        });
      },
    }),
    [userId],
  );

  return {
    parts,
    loading,
    ...actions,
  };
}
