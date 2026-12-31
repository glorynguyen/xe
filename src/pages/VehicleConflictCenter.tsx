import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../contexts/AuthContext';
import { syncOutboxTable, vehiclesTable, type LocalVehicle, type SyncOutboxEntry } from '../services/localDb';
import { getAuthSessionGeneration } from '../services/authSession';
import '../styles/VehicleConflictCenter.css';

interface VehicleConflictItem { operation: SyncOutboxEntry; vehicle?: LocalVehicle }
type QueryState =
  | { status: 'loading' | 'error'; items: VehicleConflictItem[] }
  | { status: 'ready'; items: VehicleConflictItem[] };

function formatDate(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(value);
}
function safeReason(value?: string): string {
  if (typeof value !== 'string' || !value.trim()) return 'The update could not be synchronized.';
  return Array.from(value, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || codePoint === 0x7f ? ' ' : character;
  }).join('').trim().slice(0, 180);
}

/** Read-only account-scoped view. Resolution writes remain in dedicated coordinators. */
export default function VehicleConflictCenter() {
  const { user } = useAuth();
  const [queryState, setQueryState] = useState<QueryState>({ status: 'loading', items: [] });

  useEffect(() => {
    if (!user) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQueryState({ status: 'ready', items: [] });
      return;
    }
    const userId = user.uid;
    const sessionGeneration = getAuthSessionGeneration();
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQueryState({ status: 'loading', items: [] });

    const subscription = liveQuery(async () => {
      const operations = await syncOutboxTable.where('[userId+status]').equals([userId, 'blocked']).toArray();
      const eligible = operations.filter(
        (operation) => operation.entityType === 'vehicle' && operation.operationType === 'update',
      );
      const localVehicles = await vehiclesTable.where('userId').equals(userId).toArray();
      const byId = new Map(localVehicles.map((vehicle) => [String(vehicle.id), vehicle]));
      return eligible.map((operation) => ({ operation, vehicle: byId.get(operation.localId) }))
        .sort((a, b) => b.operation.createdAt.getTime() - a.operation.createdAt.getTime());
    }).subscribe({
      next: (items) => {
        if (!active || getAuthSessionGeneration() !== sessionGeneration) return;
        setQueryState({ status: 'ready', items });
      },
      error: () => {
        if (!active || getAuthSessionGeneration() !== sessionGeneration) return;
        setQueryState({ status: 'error', items: [] });
      },
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, [user]);

  return (
    <main className="vehicle-conflicts-page" data-testid="vehicle-conflict-center">
      <header className="vehicle-conflicts-header">
        <p className="vehicle-conflicts-eyebrow">Offline sync</p>
        <h1>Sync conflicts</h1>
        <p>Vehicle updates that need your attention before they can sync.</p>
      </header>
      {queryState.status === 'loading' && <div className="vehicle-conflicts-state" role="status"><span className="spinner" aria-hidden="true" /><p>Loading sync conflicts…</p></div>}
      {queryState.status === 'error' && <section className="vehicle-conflicts-state" role="alert"><h2>Unable to load conflicts</h2><p>Your local sync queue could not be read. Reopen this page to try again.</p></section>}
      {queryState.status === 'ready' && queryState.items.length === 0 && (
        <section className="vehicle-conflicts-empty" data-testid="vehicle-conflicts-empty"><span aria-hidden="true">✓</span><h2>No sync conflicts</h2><p>Blocked Vehicle updates for this account will appear here.</p></section>
      )}
      {queryState.status === 'ready' && queryState.items.length > 0 && (
        <section aria-label="Blocked Vehicle updates" className="vehicle-conflicts-list">
          <p className="vehicle-conflicts-count">{queryState.items.length} {queryState.items.length === 1 ? 'conflict' : 'conflicts'} need attention</p>
          {queryState.items.map(({ operation, vehicle }) => (
            <article className="vehicle-conflict-card" key={operation.operationId}>
              <div className="vehicle-conflict-card-heading">
                <div><h2>{vehicle?.nickname || vehicle?.model || 'Vehicle unavailable'}</h2>{vehicle?.model && vehicle.nickname && <p>{vehicle.model}</p>}</div>
                <span className="vehicle-conflict-status">Blocked</span>
              </div>
              <dl>
                <div><dt>Created</dt><dd>{formatDate(operation.createdAt)}</dd></div>
                <div><dt>Base revision</dt><dd>{operation.baseRevision ?? 'Unknown'}</dd></div>
                <div><dt>Attempts</dt><dd>{operation.attemptCount}</dd></div>
              </dl>
              <p className="vehicle-conflict-reason">{safeReason(operation.blockedReason)}</p>
            </article>
          ))}
        </section>
      )}
    </main>
  );
}
