# Offline sync architecture and correctness invariants

## Scope and current rollout boundary

This document describes the authenticated Vehicle, Maintenance Record, custom ReminderType, Inspection, and Vehicle Document offline-first rollout. Vehicle, Maintenance Record, custom ReminderType, and Inspection UI reads/mutations are local-first through Dexie. Vehicle Document reads and writes now use Dexie for authenticated and signed-out sessions; authenticated mutations are journaled atomically, the account worker replays them, and an owner-scoped server snapshot listener materializes cloud documents into Dexie.

No Firestore Rules, indexes, Storage, Hosting, production data, or Firebase deployment
changes are part of this architecture.

## End-to-end architecture

1. **Domain mutation** — authenticated Vehicle, Maintenance Record, custom
   ReminderType, Inspection, Vehicle Document, Fuel Record, Parts, and legacy Oil Change
   providers perform supported mutations under the IndexedDB mutation lock. They verify
   account ownership and stable remote identity before changing an existing row.
2. **Atomic local intent** — a Dexie read/write transaction writes each local entity row,
   identity-map association where needed, and immutable outbox intent together. A failed
   transaction must leave none of those partial effects committed. Update/delete
   operations record same-entity ordering and explicit cross-entity dependencies.
3. **Coordination and lease** — `claimOutboxOperation` uses a Dexie transaction and an
   account-wide single-flight lease. The claim token fences stale workers; renewal and
   completion must verify owner, token, and expiry. The account lease serializes delivery,
   but does not imply ordering between unrelated entities; explicit dependencies express
   cross-entity ordering.
4. **Worker** — `processAccountSyncOutbox` selects Vehicle, custom ReminderType,
   Maintenance Record, Inspection checklist-state/log, Vehicle Document, Fuel Record,
   Parts, and legacy Oil Change work. It may requeue an expired out-of-scope lease,
   but it must never call an adapter outside this allowlist. Work is processed in
   bounded batches.
5. **Remote reconciliation** — Vehicle, Maintenance Record, Vehicle Document, Fuel Record,
   Parts, and legacy Oil Change adapters use Firestore transactions, owner/parent checks,
   stable operation receipts, and revision checks where mutable history requires them.
   Child deletes use durable tombstones; Vehicle cascade is the only physical child-delete
   path. Inspection checklist/log adapters use owner/parent checks, stable operation receipts,
   and timestamp ordering for checklist upserts/deletes. Inspection Log deletes retain a
   Firestore tombstone with a server-assigned `updatedAt` watermark; no later active snapshot
   can reverse the same remote document ID. An absence-derived local tombstone does not advance the server revision and may be
   repaired by a later server-confirmed active document, preventing a delayed cross-tab
   complete snapshot from permanently hiding a log that still exists remotely. Inspection
   and all supported vehicle-data snapshots are materialized into Dexie only after
   account/parent validation and only when no pending local operation would be overwritten.
   Vehicle Document reconciliation uses a server-assigned monotonic revision as its
   watermark, preserves remote tombstones, and treats absence as deletion only from a
   complete server-confirmed snapshot. Client timestamps remain display metadata only.
   Mutations carry baseRevision; a stale offline write is blocked as a conflict instead
   of overwriting a newer server revision. The local intent remains available for explicit
   conflict resolution.
   A retry of an operation
   whose remote outcome is unknown must be idempotent.
6. **Snapshot materialization** — owner-scoped Firestore snapshots are written to Dexie
   in a transaction. A snapshot may not overwrite a row with unresolved local intent or
   regress its revision. A deleting tombstone remains hidden and cannot be resurrected by
   an older active snapshot.
7. **Lifecycle runtime** — the App-owned account runtime gates replay on the exact
   authenticated session's sync readiness. The account outbox worker dispatches the
   enabled Vehicle, ReminderType, Maintenance Record, Inspection, Vehicle Document,
   Fuel Record, Parts, and legacy Oil Change adapters. The Inspection sync runtime owns
   the Inspection, Vehicle Document, Fuel Record, Parts, and Oil Change snapshot
   subscriptions; it recreates them when the account's Vehicle identity map changes,
   and removes them on logout/account change or while offline. Outbox observation,
   reconnect, bounded batch continuation, retry deadlines, and lease expiry remain
   owned by the account worker/runtime rather than page-level entity hooks. The runtime
   resumes from durable IndexedDB state after reconnect or app restart.
8. **Identifier boundaries** — UI Vehicle and ReminderType references use stable local
   keys. Firestore Vehicle and ReminderType references use remote document IDs. Snapshot
   mapping and provider boundaries must translate in both directions without exposing a
   remote reminder key to a UI that is looking up its local type ID.
9. **Legacy reconciliation** — an unclaimed local Vehicle may be associated with a cloud
   Vehicle only by a unique exact fingerprint; an unrelated legacy row cannot block other
   cloud Vehicles or be silently overwritten.

## Correctness invariants

### Safety

- **S1 — Account isolation:** every entity, identity-map row, outbox operation, claim,
  and remote write is scoped to the same authenticated UID. A worker stops after the
  authenticated owner changes.
- **S2 — Session readiness:** readiness belongs to the exact AuthContext sign-in session,
  not just a UID. No replay may begin until that session's ownership/migration checks
  complete. AuthContext advances an in-memory session generation on every auth-state
  transition; the App-owned replay runtime captures it once for the full bounded replay
  cycle and passes it to every batch. Workers recheck it before delivery, lease renewal,
  and claim completion (including inside the IndexedDB finish transaction).
  A late async result from an earlier session cannot announce readiness or acknowledge
  work in a newer session.
- **S3 — Atomic mutation:** authenticated Vehicle local state, identity mapping, and
  outbox intent commit atomically. No network availability is required for the local
  transaction.
- **S4 — Stable intent:** operation ID and remote ID survive retry/restart. Replaying an
  operation cannot create a duplicate remote effect.
- **S5 — Single-flight fencing:** at most one live account lease may own delivery.
  A stale token, expired lease, or changed owner cannot acknowledge or release a newer
  claim.
- **S6 — Adapter isolation:** the account worker dispatches only the enabled Vehicle, custom ReminderType, Maintenance Record, Inspection checklist-state/log, Vehicle Document, Fuel Record, Parts, and legacy Oil Change adapters. A future entity remains dormant until its provider, adapter, snapshot reconciliation, account lifecycle, and Rules are complete; releasing an expired out-of-scope lease only returns it to pending.
- **S12 — Inspection snapshot safety:** Inspection cloud snapshots are owner- and parent-validated, translated through the Vehicle identity map, and cannot overwrite non-acknowledged local intent. A checklist tombstone cannot be reversed by an older active snapshot. Inspection Log deletes are server-timestamped Firestore tombstones; the revision watermark rejects older active snapshots. Absence-derived local tombstones are distinguished from server tombstones and can be repaired by a later authoritative active document, so a stale complete snapshot from another tab cannot permanently hide a live log. A malformed log document is never interpreted as remote absence.
- **S13 — Vehicle Document snapshot safety:** only complete server-confirmed owner-scoped snapshots are authoritative. Every active document must resolve to an owner-matched local Vehicle whose identity is not remotely tombstoned and whose local lifecycle is not deleting; a retained local Vehicle row cannot override a parent identity tombstone. Non-acknowledged local intent wins; timestamp watermarks and durable tombstones prevent stale resurrection; unrelated legacy local rows are never overwritten on a remote-ID collision.
- **S7 — Ordering:** earlier unresolved operations for the same entity block later
  operations. Cross-entity ordering is represented by explicit operation dependencies,
  not by accidental global sequence order.
- **S8 — Snapshot monotonicity:** snapshots from another owner are rejected; snapshots
  cannot overwrite unresolved local intent or lower the local acknowledged revision.
  Complete-snapshot absence is recorded with explicit provenance and does not advance the
  server revision watermark. A later active snapshot may repair that provisional absence
  only when its server revision is equal to or newer than the retained watermark.
- **S9 — Deletion monotonicity:** an authoritative remote tombstone is terminal for
  that remote document ID, hidden from normal reads, and cannot be reversed by an active
  snapshot. Firestore Rules reject updates after a child record is tombstoned. A
  snapshot-absence tombstone is provisional and may be repaired by an equal/newer active
  snapshot. Legacy tombstones with unknown provenance remain fail-closed.
- **S10 — Ambiguous outcome:** if a request may have reached Firestore but the response
  was lost, retain the durable operation identity and do not falsely acknowledge it.
  Reclaim only after lease expiry and retry idempotently.
- **S11 — Canonical reminder IDs:** a Vehicle interval key exposed to the UI must match
  the corresponding ReminderType ID. The outbox serializes mapped local keys to Firestore
  document IDs; a cloud-created type without a local mapping is preserved as an opaque
  remote key rather than causing an unrelated Vehicle edit to fail.

### Liveness

- **L1 — Bounded progress:** each worker invocation has a finite batch/runtime budget.
  If more eligible work remains after a full batch, another bounded invocation is
  scheduled without requiring another user mutation.
- **L2 — Retry progress:** retryable failures are scheduled for their persisted
  `nextAttemptAt`; an expired ambiguous claim is reconsidered after its lease expires.
- **L3 — Restart recovery:** after app restart, pending work, retry deadlines, and
  expiring leases are reconstructed from IndexedDB and scheduled again.
- **L4 — Independent progress:** an expired lease for an entity outside the active
  worker's adapter scope cannot indefinitely prevent unrelated eligible work. Its
  operation remains pending for its owning worker.
- **L5 — Fail-closed legacy state:** an inFlight row with missing/invalid lease metadata
  is ambiguous and blocks automatic recovery. It requires explicit reconciliation;
  it must never be silently treated as expired.

Liveness is conditional on the account remaining authenticated, the network eventually
being available, Firestore becoming available, dependencies eventually being acknowledged,
and no unresolved fail-closed legacy lease remaining.

## Adversarial verification matrix

| Scenario | Required assertion | Verification |
|---|---|---|
| Logout then login with the same UID | Old session readiness is not reused; replay waits for the new migration | `useVehicles.test.ts` |
| Account switch while migration is pending | Late completion from the old session cannot emit readiness | `App.tsx` effect cancellation; add/retain lifecycle regression |
| Two tabs claim the same account | Dexie transaction/fencing permits only one live claim | lease tests + browser multi-page regression |
| Expired non-Vehicle lease before Vehicle work | Vehicle requeues the foreign lease without dispatching its adapter, then progresses | `outboxLease.test.ts`, worker tests |
| Queue larger than ten | A full batch causes another bounded batch without another user event | worker + hook tests |
| Network loss after request send | Operation remains unacknowledged/inFlight until expiry and can be retried idempotently | worker ambiguous-outcome test + emulator regression |
| App restart with pending work | Startup resumes durable operations after readiness | `offline-sync-regression.spec.ts` |
| Old snapshot after newer local update | Pending intent wins; stale revision cannot overwrite local state | snapshot reconciliation tests |
| Old active snapshot after delete tombstone | Vehicle remains hidden; tombstone cannot regress | snapshot reconciliation tests |
| Cross-tab Inspection Log ordering | A stale complete snapshot cannot permanently hide a live log; a versioned remote tombstone rejects an older active snapshot | `inspectionSnapshotReconciliation.test.ts`, Firestore Emulator outbox/rules tests |
| Cross-tab Fuel, Parts, Oil Change and Vehicle Document snapshots | An absence observed by one tab is provisional; an equal/newer active snapshot from another tab repairs it, while explicit remote tombstones remain revision-fenced | Per-entity snapshot reconciliation tests |
| Retry deadline | Worker wakes at `nextAttemptAt` without a new user mutation | hook scheduler test |
| Reminder type created online | Vehicle interval and ReminderType UI IDs agree; Firestore payload keeps remote ID | reminder provider + Vehicle provider tests |
| One unclaimed local Vehicle | Unrelated cloud Vehicles still materialize; exact unique legacy matches reuse the local key | snapshot reconciliation tests |
| Page mounts after App sync readiness | It delegates replay to the App-owned runtime; no second scheduler is created | `useVehicles.test.ts` |
| Vehicle delete races a delayed child create | Parent tombstone fences every child collection; cascade drains only matching-owner rows and preserves user-wide/foreign rows | `vehicle-delete-adversarial.spec.ts` |
| Receipt upload completes after account switch | Original UID remains the only Storage path; neither cloud nor local job is acknowledged by the stale session | `receiptPhotoWorker.test.ts` |
| Storage succeeds but cloud acknowledgement is ambiguous | Retry reuses the same owner, photo ID, and durable job ID; local job is not completed before cloud acknowledgement | `receiptPhotoWorker.test.ts` |

- **S14 — Fuel Record convergence:** Fuel mutations are Dexie-first and journaled atomically with identity/outbox state. The account runtime reconciles complete owner snapshots; deletes are revisioned tombstones; Vehicle deletion waits for pending child operations and drains remote Fuel documents only after the parent is reserved for deletion.
- **S15 — Parts concurrency and parent safety:** Parts may be Vehicle-scoped or account-wide. Quantity changes are absolute targets with baseRevision; stale writes are conflicts, never increments replayed twice. Snapshot reconciliation cannot overwrite pending local Part intent or resurrect a Part tombstone. A Vehicle-scoped Part snapshot must resolve an owner-matched Vehicle identity that is not remotely tombstoned; an active local Vehicle row does not override a parent identity tombstone. Account-wide Parts do not require a Vehicle parent.
- **S16 — Legacy Oil Change identity:** legacy Oil Changes remain in `oilChanges`, preserve numeric Dexie IDs through the identity map, and are never silently converted to Maintenance Records. Device-local history is claimed only after explicit account choice.
- **S17 — Pending-intent query safety:** pending-operation checks and dependency collection must not rely on the compound `[userId+entityType+localId+sequence]` range. Query an indexed account/entity scope and filter the full operation identity/status so a missed compound-index row cannot let a cloud snapshot overwrite pending local intent. `acknowledged` and `superseded` are terminal and must not block snapshot convergence; `pending`, `inFlight`, and `blocked` remain protected.

- **S18 — Vehicle cascade ownership and late-write fencing:** remote cascade drains only children matching both the deleting Vehicle ID and authenticated owner. Once the parent is reserved as deleting, every Vehicle-scoped child collection rejects late creates; user-wide records and foreign-owner rows remain untouched.
- **S19 — Receipt-photo session ownership and retry:** each Storage side effect is bound to the originating UID and photo ID. A session change prevents stale cloud/local acknowledgement and local-byte cleanup. If Storage succeeds but cloud acknowledgement is ambiguous, the durable job ID is reused and the upload remains idempotent.

- **S20 — Vehicle per-operation receipt durability:** each Vehicle outbox update has an immutable owner-scoped receipt keyed by operation ID. The receipt and corresponding aggregate revision update commit atomically. A retry with the same operation ID and immutable intent returns its original logical acknowledgement even after later mutations; a reused ID with a different owner, base revision, operation kind, or payload fingerprint fails closed. A missing receipt never overrides a stale-base conflict. Receipt retention must cover the full retry/recovery horizon; no TTL is permitted until that horizon and an archival protocol are explicit.

## Known limitations

- Inspection checklist/log, Vehicle Documents, Fuel Records, Parts, and legacy Oil Changes
  are enabled in account replay and have owner-scoped snapshot reconciliation. Fuel records
  and Parts may be Vehicle-scoped; Parts may also be account-wide. Legacy Oil Changes keep
  their numeric local primary keys and remain in the distinct `oilChanges` collection.
  Parts quantity changes are absolute target updates guarded by base revisions, never
  replayed increments. Vehicle and Maintenance Record operations may depend on custom
  ReminderType operations, so that adapter remains enabled with them.
- Receipt-photo binary content uses a separate durable queue and Firestore lease, not the
  Maintenance Record outbox. Each signed-in local photo job ID is derived from its owning
  Maintenance Record operation ID, photo ID, and action. The Maintenance Record Firestore
  transaction creates the matching receipt-photo intent atomically with the record
  revision, so the Storage worker cannot upload/delete against an uncommitted record
  mutation. The App-owned account sync runtime runs the bounded photo worker after the
  record outbox pass and wakes it on startup, local queue changes, reconnect, retry
  deadlines, and owner-scoped Firestore intent transitions from other devices. The cloud
  listener ignores its initial snapshot and `inFlight` lease churn, coalesces actionable
  pending/terminal changes, and is removed when the authenticated session changes.
- Uploads require the originating device's local blob; reconciliation must not import a
  remote upload job onto a device that cannot supply its bytes. Deletes are idempotent and
  may be completed by another account device. Local bytes are removed only after the cloud
  Storage delete and both cloud/local job acknowledgements; reconciliation also completes
  that cleanup if a tab closes between acknowledgements. Firestore cloud leases fence
  concurrent devices, while local leases fence tabs on one device. This is at-least-once,
  idempotent delivery, not an exactly-once guarantee.
- Complete-snapshot absence provenance is stored separately from an authoritative remote
  tombstone for Fuel Records, Parts, legacy Oil Changes, Vehicle Documents, and Inspection
  Logs. Absence observations preserve the last server revision and can be repaired by an
  equal/newer active snapshot; explicit remote tombstones remain revision-fenced. Older
  tombstones without provenance are treated conservatively as authoritative.
- A legacy `inFlight` operation with no valid lease expiry remains fail-closed because
  the remote outcome cannot be inferred safely. This is a manual-reconciliation state,
  not an automatically recoverable retry.
- Eventual delivery cannot be guaranteed while the user is signed out, offline forever,
  a dependency remains unresolved, or a permanent conflict/validation error is blocked.
