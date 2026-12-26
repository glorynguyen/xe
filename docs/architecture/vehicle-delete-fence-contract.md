# Vehicle delete fence contract

**Status:** Proposed contract for review; documentation only. No runtime behavior or Firestore Rules change is authorized by this document.
**Scope:** Resumable, account-scoped remote deletion of a Vehicle and its existing cloud child collections before Vehicle delete replay is enabled.
**Related decisions:** `docs/architecture/offline-sync-audit.md`, especially the Dexie-centric architecture, ordered outbox, Vehicle delete intent foundation, and Vehicle revision/conflict prototype; `docs/architecture/offline-sync-write-path-inventory.md`, especially the Vehicle delete compatibility contract.

## 1. Problem and safety invariant

The current signed-in IndexedDB delete path commits one atomic local Dexie cascade and records one logical Vehicle-delete outbox operation. The current Firestore path separately queries and batch-deletes child collections before deleting the parent. Firestore batches are bounded and the complete cascade is not one atomic cross-collection transaction.

A retryable sequence alone is insufficient. While a cascade is in progress, another tab, device, or older client could create or update a child, or update the Vehicle itself. The delete could then finish with an orphan, or a later write could recreate data under a deleted Vehicle.

**Primary invariant:** Once a Vehicle delete reservation is committed remotely, no supported client may create or update that Vehicle or any of its cloud children. The reservation remains durable until the cascade is complete and the parent is deleted. A retry for the same logical operation can resume; a different delete operation cannot take over silently.

Additional invariants:

1. Every operation is scoped to the authenticated owner and the stable remote Vehicle document ID.
2. A stale delete must not silently delete a Vehicle that changed after the local delete intent was captured.
3. Child cleanup is bounded, repeatable, and idempotent; a crash never loses the delete intent or makes the parent appear active again.
4. The parent is deleted only after every in-scope remote child collection has been checked and drained.
5. A pending child operation must not be replayed after the parent delete reservation or after the parent is deleted.
6. Local Dexie cascade atomicity and local receipt-photo reference cleanup remain unchanged.
7. Fuel, Parts, and receipt-photo blobs remain local-only. Legacy cloud `oilChanges` remain included in the established remote Vehicle delete cascade for compatibility, even though they are not normal sync entities.

## 2. Proposed remote lifecycle

The Vehicle document has two logical lifecycle states:

- `active`: normal Vehicle reads and supported mutations are allowed.
- `deleting`: a durable delete reservation exists; Vehicle updates and child creates/updates are rejected. Only the matching delete workflow may drain children and finalize deletion.

The reservation should be represented on the parent document, not only in the local outbox. The proposed minimum metadata is:

| Field | Purpose |
| --- | --- |
| `lifecycle` | `active` or `deleting`; absent on legacy documents is interpreted as `active` during migration/rollout |
| `deleteOperationId` | Stable outbox operation ID that owns the reservation |
| `deleteRequestedAt` | Server timestamp for diagnostics and recovery |
| `revision` | Existing monotonic Vehicle revision; reservation increments it |

These names are a proposed wire contract, not a claim that the fields already exist. Do not add them to production code or Rules until the schema and compatibility review is complete.

### 2.1 Reserve

The replay worker reserves deletion in a Firestore transaction:

1. Read the parent by its persisted remote ID.
2. Verify the authenticated UID owns the Vehicle.
3. If the parent is absent, require a matching server-owned delete receipt for this operation ID, UID, and remote Vehicle ID before treating the operation as complete. Without that receipt, block as an unexpected missing-parent conflict; do not recreate or silently acknowledge it.
4. If lifecycle is `deleting` with the same `deleteOperationId`, treat reservation as already acquired and resume.
5. If lifecycle is `deleting` with a different operation ID, stop with a recoverable delete-conflict state. Never replace another operation's reservation automatically.
6. Require the current revision to equal the delete operation's captured `baseRevision` (with the established legacy missing-revision-as-zero rule). If it differs, block as a conflict; do not reserve or cascade.
7. Atomically set lifecycle to `deleting`, record the operation ID and server timestamp, and increment revision.

The transaction is the linearization point: writes that commit before it are part of the state to be deleted; writes evaluated after it must be rejected by Rules. A transaction retry must re-evaluate all conditions.

### 2.2 Fence all writes

Firestore Rules must enforce the fence, not merely rely on the current UI or worker:

- Vehicle create must initialize the supported lifecycle state as `active` and follow the existing revision contract.
- Vehicle update must require the existing parent to be `active`, preserve ownership, and follow the revision increment contract. A normal update must not set or clear delete-reservation fields.
- Every in-scope child create or update must verify that its parent Vehicle exists, belongs to the same UID, and is `active`.
- Ordinary child deletion by the owner remains allowed while the parent is `active`; cascade child deletion by the owner is allowed while the parent is `deleting`. In neither state may a delete change ownership or create/update a child.
- Direct client deletion of the parent is denied. Firestore Rules cannot prove that several child collections are empty, so a client-side query followed by a parent delete is not a sufficient enforcement boundary. Parent finalization must go through a trusted server-side finalizer (for example, an authenticated callable function) that verifies the caller owns the Vehicle, verifies the matching reservation, checks every child collection is empty, then re-reads the parent in a transaction and deletes it only if the same reservation still exists.

The exact Rules implementation must account for every supported child collection and every existing write path, including legacy `oilChanges` cleanup. Parent lookup must use a stable remote Vehicle document identity; do not assume a child `vehicleId` can always be used as a document path without normalizing its historical string/numeric representation. If a legacy child cannot be resolved unambiguously to the remote parent, it needs an explicit backfill or a trusted migration path before that writer is allowed under the fence. The Rules emulator tests must prove that a child create/update racing the reservation is either committed before the reservation and subsequently deleted, or rejected after the reservation. There must be no successful write after the fence.

**Compatibility gate:** Rules are authoritative for old clients too. Deploying the fence Rules while older supported clients still write child documents without checking the parent will cause those writes to be rejected once deletion is reserved. Decide and validate the minimum supported client version / rollout strategy before deploying the Rules. Do not weaken the fence to preserve unsafe post-reservation writes.

### 2.3 Drain children

After reservation, the worker processes the existing remote delete compatibility set, scoped by both owner UID and Vehicle ID:

1. `oilChanges`
2. `maintenanceRecords`
3. `reminderTypes`
4. `inspectionChecklistStates`
5. `inspectionLogs`
6. `vehicleDocuments`

For numeric local Vehicle IDs, preserve the existing compatibility query behavior for both string and numeric `vehicleId` representations.

For each collection:

- Query only documents belonging to the active UID and target Vehicle.
- Delete in bounded Firestore batches (maximum 450 writes per batch, retaining headroom below the 500-write limit).
- Await each batch commit before querying again.
- Re-query until no matching documents remain.
- A retry starts from the first collection and re-queries current remote state; it does not trust a volatile in-memory cursor or assume prior batches completed.
- A permission, validation, or ownership failure blocks the operation and preserves the local outbox intent. A transient failure is retryable with bounded backoff.

The parent remains `deleting` throughout this phase. Never reset it to `active` merely because a batch failed or the app restarted.

### 2.4 Finalize

After every child collection has been re-queried and found empty:

1. Call the trusted server-side finalizer with the authenticated UID, remote Vehicle ID, and operation ID.
2. The finalizer verifies ownership and the matching `deleting` reservation, queries all six child collections with owner + Vehicle filters, and refuses finalization if any matching child remains.
3. In a server-side Firestore transaction, re-read the parent; verify the same owner, lifecycle, and operation ID; then create a server-owned delete receipt containing the operation ID, UID, remote Vehicle ID, and completion timestamp, and delete the parent in the same transaction. If the parent is already absent, return idempotent success only when the matching receipt exists; otherwise return a missing-parent conflict.
4. Only after the finalizer reports success, durably mark the outbox operation acknowledged in Dexie. The local acknowledgement must be idempotent and must not remove unrelated operations.

If the parent is present but the reservation does not match, block rather than deleting it. The worker must never finalize a different operation's reservation.

The child drain and parent deletion are not one distributed transaction. Safety comes from the durable parent fence, Rules rejecting new writes, re-query-on-retry, and a trusted finalizer. Because Rules block every child create/update after reservation and child deletes only remove data, a collection observed empty stays empty. The finalizer must still re-read the parent and verify the reservation transactionally before deleting it.

## 3. Local mutation and outbox ordering

The existing local Vehicle delete transaction remains the atomic boundary for the Vehicle row, local child rows, logical delete intent, and receipt-photo reference cleanup.

Before replay is enabled, the local mutation contract must also guarantee:

- A child mutation checks that its parent Vehicle still exists and is owned by the same account inside the same Dexie transaction that writes the child and its outbox operation.
- A Vehicle delete transaction serializes against child mutation transactions. Once the local Vehicle row is removed and the delete intent commits, a later child mutation must fail closed rather than enqueueing a child create/update.
- The Vehicle delete operation depends on all earlier non-acknowledged operations for that Vehicle **and its in-scope children**, not only earlier Vehicle operations.
- The replay scheduler never starts the Vehicle delete until those dependencies are acknowledged or explicitly resolved. It must not skip a blocked child operation and then delete its parent.
- Once the remote reservation exists, any delayed/retried child operation is rejected by Rules and remains blocked; it must not be retried after the parent is gone.
- Account A's delete operation and reservation are never used by account B.

The dependency graph must use stable operation IDs and explicit parent/child identity references. Do not infer dependencies from timestamps or display fields.

## 4. Recovery model

The local outbox is the durable source of retry intent; the parent document is the durable remote fence. A server-owned receipt (for example, `vehicleDeleteReceipts/{operationId}`) is the durable proof that the remote delete completed and prevents an absent parent from being mistaken for a successful delete.

| Interruption point | Expected recovery |
| --- | --- |
| Before reservation commits | Retry reservation using the same operation ID and base revision. |
| After reservation, before first child query | Read matching reservation and start draining. |
| After any child batch commits | Re-query all target collections; already deleted documents are absent and remaining documents are deleted. |
| After all children are drained, before parent delete | Re-check the reservation and finalize. |
| After parent delete, before local acknowledgement | Verify the matching server-owned delete receipt, then persist local acknowledgement. |
| Another delete operation finds an existing reservation | Block as a conflicting operation; do not take over or clear the reservation. |
| Account changes or user signs out | Do not replay. Preserve the operation and reservation; resume only when the same UID is authenticated. |

No automatic reservation timeout or cleanup-to-active transition is proposed. Clearing a reservation could reopen writes while the original delete intent still exists. If a future product requirement needs cancellation, define a separate authenticated cancellation protocol with proof that no child deletion has started; do not implement timeout-based un-fencing.

A permanently blocked reservation requires a visible/recoverable diagnostic and an explicit resolution path. It must not be silently discarded from the outbox or cleared from the parent.

## 5. Concurrency and multi-tab behavior

- Use the existing planned account-scoped durable Dexie lease to ensure only one replay worker in the same browser profile claims an account queue at a time.
- Reservation is idempotent for the same operation ID, so a duplicate worker cannot create a second logical reservation.
- Firestore Rules remain the cross-client write fence; the Dexie lease is not a security boundary and does not replace Rules.
- If two devices independently request deletion, the first valid reservation wins. The other operation observes a different reservation ID and enters a recoverable conflict state. It must not assume it owns the cascade.
- A stale worker may retry idempotent child deletes, but it must re-check reservation ownership before every phase transition and before parent finalization.

## 6. Required Firebase Emulator proof

Do not implement replay or deploy the new Rules until the following contract tests pass. Tests should use the Auth and Firestore Emulators and assert persisted cloud state, not only mocked provider calls.

### Reservation and revision

1. Owner can reserve an active Vehicle using the captured base revision; lifecycle becomes `deleting`, operation ID is persisted, and revision increments once.
2. Repeating reservation with the same operation ID is idempotent and does not increment revision again.
3. A different operation ID cannot take over an existing reservation.
4. A stale base revision cannot reserve deletion and does not delete any child.
5. A legacy document without revision follows the existing revision-zero compatibility rule.
6. A non-owner cannot reserve, inspect through owner-scoped queries, drain, or finalize another account's Vehicle.

### Write fencing and races

7. Vehicle update after reservation is rejected.
8. Child create and update after reservation are rejected for every in-scope child collection.
9. A child write racing reservation has only two valid outcomes: it commits before reservation and is later removed, or it is rejected after reservation.
10. Ordinary child delete by the owner remains allowed while the parent is active; cascade child deletes are allowed while it is deleting; unauthorized deletes are rejected in both states.
11. Direct client parent deletion is rejected. The trusted finalizer refuses to delete a parent while any matching child remains.
12. After parent deletion, no child create/update can succeed for that Vehicle.
13. Rules cover legacy `oilChanges` and both supported Vehicle ID representations without broadening owner access.

### Cascade, retries, and crash recovery

14. More than 450 children in a collection are drained in multiple bounded batches.
15. Inject failure after a committed child batch; retry drains only the remaining matching documents.
16. Inject failure between collections; retry resumes by re-querying and completes all collections.
17. Inject failure after all children are deleted but before finalization; retry invokes the finalizer and deletes the parent.
18. The finalizer refuses to delete the parent if any matching child remains, including a child in a later collection.
19. Inject failure after parent deletion but before local acknowledgement; retry recognizes remote completion only through the matching receipt and acknowledges exactly once.
20. A child operation pending before delete is ordered ahead of the parent delete; a blocked dependency prevents deletion from starting.
21. Two concurrent delete requests with different operation IDs produce one reservation owner and one recoverable conflict.
22. Repeated retries do not delete records belonging to another UID or another Vehicle.

### Local atomicity and account recovery

23. Child mutation racing local Vehicle delete cannot commit an orphaned child/outbox operation after the delete transaction commits.
24. Failure during local receipt-photo cleanup rolls back the Vehicle delete intent and the entire local cascade, preserving the existing regression.
25. Sign-out/account switch never replays the operation under another UID; signing back into the original UID can resume.
26. Parent reservation remains durable across app reload and browser restart; no timeout clears it.

## 7. Rollout and stop conditions

Rollout order:

1. Finalize the wire fields, Rules contract, trusted finalizer API, and server-owned completion receipt, including all child collections and legacy compatibility.
2. Add Emulator Rules tests for reservation and every fenced child write path; add callable-function emulator tests for finalizer authorization, empty-child enforcement, and atomic receipt + parent deletion.
3. Implement local child-mutation parent checks and complete delete dependency capture in Dexie transactions.
4. Implement reservation, bounded child drain, trusted finalization, retry, and durable acknowledgement behind a disabled replay flag.
5. Run crash-injection and account-isolation tests against Firebase Emulators.
6. Decide minimum supported client version and deploy compatible client/Rules in a controlled sequence.
7. Only then enable Vehicle delete replay for a limited test cohort; do not switch Vehicle UI reads to Dexie as an implicit side effect.

Stop the rollout if any supported child writer bypasses the fence, if an old client can still write after reservation, if a delete can proceed with unresolved child dependencies, if a retry can take over a different reservation, or if any failure can discard local intent.

## 8. Explicit non-goals

This contract does not:

- Implement the outbox replay worker.
- Enable any automatic sync or production rollout.
- Switch Vehicle reads or writes to a Dexie-only UI path.
- Define conflict UX for ordinary Vehicle edits beyond blocking a stale delete.
- Synchronize Fuel, Parts, or receipt-photo blobs.
- Expand the cloud entity scope.
- Claim exactly-once delivery or a distributed transaction across Firestore collections.
- Let a client bypass the trusted finalizer and directly delete the parent after a best-effort child query.

## 9. Decision status

The proposal is intentionally conservative. The existing Vehicle revision prototype provides the optimistic concurrency primitive for reservation, while the existing delete outbox operation provides durable local intent. The missing contract is the remote lifecycle fence and its interaction with child writes, dependencies, and recovery.

**Decision requested in review:** confirm the lifecycle fields and Rules semantics, especially whether all in-scope child collections can enforce parent-active checks without breaking supported legacy clients. Until that review and the Emulator proof are complete, Vehicle delete replay remains prohibited.
