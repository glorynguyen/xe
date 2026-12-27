# Vehicle offline-first CRUD and replay

## Scope

Authenticated Vehicle reads and writes use Dexie. Every Vehicle create, update,
and delete is committed locally with its account-scoped identity and immutable
outbox intent in one transaction. Firestore snapshots are mirrored into Dexie;
they are not the interactive CRUD source.

Only the vehicle entity's outbox entries are replayed by the automatic runtime.
The generic worker and other entity adapters remain available for existing
tests and future phases but are not activated by this rollout.

## Runtime lifecycle

- The runtime waits until the account's sign-in migration/conflict flow has
  completed and emits the vehicle-sync-ready event.
- While online, the app subscribes to owner-scoped Firestore Vehicle snapshots
  and runs a bounded Vehicle-only outbox batch.
- A local Vehicle mutation triggers a replay attempt when online. The browser's
  online event retries pending work after reconnect.
- Outbox claims retain account ownership, a single-flight lease, operation IDs,
  retry classification, and dependency checks.
- Acknowledging a Vehicle operation updates its acknowledged revision on the
  local row in the same Dexie transaction as the outbox acknowledgement. This
  keeps the next local edit based on the server revision even when the Firestore
  snapshot arrived while the operation was still in flight.

## Safety boundaries

- Non-Vehicle outbox rows are never selected or dispatched by the automatic
  Vehicle replay entry point.
- The account-wide lease still prevents concurrent delivery if another entity
  already owns an active lease.
- A Vehicle operation with a dependency on an unacknowledged non-Vehicle
  operation waits; this phase does not silently activate that entity's adapter.
- Vehicle deletion replays the existing owner-scoped tombstone/cascade adapter.
  Pending child-operation dependencies must be acknowledged before the parent
  delete can run.
- No Firestore Rules, indexes, Storage, Hosting, production data, or Firebase
  deployment changes are included.

## End-to-end verification

The Firebase Emulator Playwright regression covers offline Vehicle creation,
offline update, reconnect replay, remote revision checks, local acknowledged
revision advancement, reload persistence, offline deletion, remote tombstone
verification, and proof that a pending maintenance-record outbox row is not
dispatched by the Vehicle-only worker.
