import { syncOutboxTable, type SyncEntityType, type SyncOutboxEntry } from './localDb';

/**
 * Read all outbox operations for one account-scoped entity.
 *
 * Query the indexed entityType first and apply owner/local identity filters
 * after reading. This keeps pending detection and mutation dependency
 * collection on one query contract instead of separate compound-index ranges.
 */
export async function getOutboxOperationsForEntity(
  userId: string,
  entityType: SyncEntityType,
  localId: string,
): Promise<SyncOutboxEntry[]> {
  if (!userId.trim() || !localId.trim()) return [];
  return syncOutboxTable
    .where('entityType')
    .equals(entityType)
    .filter((operation) => operation.userId === userId && operation.localId === localId)
    .toArray();
}

export async function getPendingOutboxOperationsForEntity(
  userId: string,
  entityType: SyncEntityType,
  localId: string,
): Promise<SyncOutboxEntry[]> {
  return (await getOutboxOperationsForEntity(userId, entityType, localId))
    .filter((operation) => operation.status !== 'acknowledged' && operation.status !== 'superseded');
}
