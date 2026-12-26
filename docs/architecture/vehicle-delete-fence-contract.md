# Vehicle delete fence contract

**Status:** Finalized implementation contract. PR #111 adds the authenticated callable foundation and Emulator coverage; Firestore Rules, client replay, and production rollout remain separate and gated.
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

## 2. Remote lifecycle contract

The Vehicle document has two logical lifecycle states:

- `active`: normal Vehicle reads and supported mutations are allowed.
- `deleting`: a durable delete reservation exists; Vehicle updates and child creates/updates are rejected. Only the matching delete workflow may drain children and finalize deletion.

The reservation is represented on the parent document, not only in the local outbox. The wire fields and types are fixed as follows:

| Field | Purpose |
| --- | --- |
| `lifecycle` | String enum `active` or `deleting`; absent only on legacy documents is interpreted as `active` |
| `deleteOperationId` | Non-empty, globally unique, stable outbox operation ID that owns the reservation; present only while deleting |
| `deleteRequestedAt` | Firestore server timestamp for diagnostics and recovery; present only while deleting |
| `revision` | Existing non-negative integer monotonic Vehicle revision; reservation increments it exactly once |

These fields are the agreed wire contract, not a claim that they already exist. They must be introduced only with the Functions/Rules implementation and the compatibility gates in section 7.

### 2.1 Reserve

Reservation is a privileged state transition and must not be performed by a client Firestore write. The replay worker calls the authenticated callable `reserveVehicleDelete` with `{ vehicleId, operationId, baseRevision }`; the backend derives the UID from the verified callable auth context and performs the reservation in a Firestore transaction:

1. Validate the authenticated UID, non-empty stable remote Vehicle document ID, and stable operation ID (non-empty, at most 128 characters, and containing no `/`). Require `baseRevision` to be a non-negative integer. Never accept a caller-supplied UID as authority.
2. Read the parent by its persisted remote document ID and read `vehicleDeleteReceipts/{operationId}` in the same transaction. Verify that the parent's `userId` equals the authenticated UID.
3. If the parent is absent, require a matching server-owned receipt for this operation ID, UID, and remote Vehicle ID before treating the operation as complete. Without that receipt, return a missing-parent conflict; do not recreate or silently acknowledge it. If the parent exists but any receipt already occupies this operation ID, return a receipt-collision/inconsistent-state conflict; never overwrite or reuse it.
4. If lifecycle is `deleting` with the same `deleteOperationId`, return idempotent `already_reserved` without incrementing revision again.
5. If lifecycle is `deleting` with a different operation ID, return a recoverable conflict. Never replace another operation's reservation automatically.
6. Treat an absent lifecycle as `active` only for legacy parent documents. Reject unknown lifecycle values. Require the current revision (missing means 0 under the existing revision contract) to equal the captured `baseRevision`; otherwise return a stale-revision conflict without reserving or cascading.
7. Atomically set `lifecycle: deleting`, `deleteOperationId`, server-generated `deleteRequestedAt`, and `revision = currentRevision + 1`.

The successful transaction commit is the linearization point: child writes committed before it are in the state to be drained; client writes evaluated after it must be rejected by Rules. A transaction retry must re-evaluate every condition. A retry for the same operation ID must not increment revision again.

### 2.2 Fence all writes

Firestore Rules enforce the fence; they do not authorize either lifecycle transition:

- New Vehicle creates must write `lifecycle: active` and `revision: 1`. Legacy parent documents with no lifecycle field are interpreted as active; unknown values fail closed.
- Client Vehicle updates require the existing lifecycle to be active, preserve `userId`, and follow the existing revision increment contract. Clients cannot add, change, or clear `lifecycle`, `deleteOperationId`, or `deleteRequestedAt`. The trusted reservation callable is the only writer of those fields.
- Vehicle parent deletion is denied to every client, including admins using the client SDK. The trusted finalizer is the only parent-deletion path.
- Every vehicle-bound child create/update requires an existing parent referenced by the child’s stable remote `vehicleId`, with matching `userId` and active lifecycle. The `vehicleId` and `userId` fields must be immutable on update. A scoped `reminderTypes` record with a `vehicleId` is vehicle-bound; a user-wide reminder type with no `vehicleId` remains user-scoped and is not part of a particular Vehicle cascade.
- Child deletion is monotonic and may be allowed to the owner while the parent is active or deleting. It must never create/update data or change ownership. The cascade must still query by both owner UID and Vehicle ID.
- Admin status must not bypass the lifecycle fence or permit client parent deletion. Any privileged maintenance writer must use a separately authenticated server path that obeys the same parent lifecycle protocol. Every Admin SDK child create/update must read the parent and write the child in the same Firestore transaction; this makes it serialize against the reservation transaction. A privileged writer must reject a missing, foreign-owned, or non-active parent. A check-then-write sequence outside one transaction is not sufficient.
- Direct client parent deletion is denied because Rules cannot prove that several child collections are empty. The authenticated `finalizeVehicleDelete` callable verifies ownership and the matching reservation, checks all in-scope child collections are empty, then re-reads the parent in a transaction and atomically creates the completion receipt and deletes the parent.

The current provider stores the remote Vehicle document ID in child `vehicleId` fields for normal cloud writes, but historical records may contain numeric `vehicleId` values. Rules must not guess that a local numeric ID is the remote document ID. The compatibility policy is therefore: new/updated vehicle-bound child writes must use the stable remote Vehicle document ID as a string; legacy numeric child rows remain eligible for owner-scoped deletion during cascade but must be backfilled or explicitly quarantined before any client writer that could recreate/update them is supported under the fence. Do not weaken Rules to accept an unresolved numeric reference. The existing delete query must continue checking both string and numeric representations so old rows are not orphaned.

The exact Rules implementation must account for all six cascade collections and every write path. `reminderTypes` without `vehicleId` are user-wide and are not children of a particular Vehicle; scoped reminder types are. For inspection checklist state, the composite document ID does not replace the required explicit `vehicleId` parent reference. The Emulator tests must prove that a child create/update racing reservation is either committed before reservation and subsequently drained, or rejected after reservation. No successful vehicle-bound create/update may commit after the fence.

**Compatibility gate:** Rules are authoritative for old clients too. Deploying the fence Rules while older supported clients still write child documents without checking the parent will cause those writes to be rejected once deletion is reserved. Decide and validate the minimum supported client version / rollout strategy before deploying the Rules. Do not weaken the fence to preserve unsafe post-reservation writes.

### 2.3 Drain children

After reservation, the worker processes the existing remote delete compatibility set, scoped by both owner UID and Vehicle ID. For `reminderTypes`, only documents with a matching `vehicleId` are in scope; user-wide reminder types without `vehicleId` are preserved:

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

After every child collection has been re-queried and found empty, call the authenticated `finalizeVehicleDelete` callable with `{ vehicleId, operationId }`. The backend derives UID from callable auth and:

1. Derives the UID from the verified callable auth context; no caller-supplied UID is accepted as authority.
2. Starts a server-side Firestore transaction and reads the parent, `vehicleDeleteReceipts/{operationId}`, and all six cascade queries using both owner UID and Vehicle ID filters, including both historical string/numeric query forms where applicable. The collection queries use `limit(1)` because finalization only needs to prove emptiness. Keeping these reads inside the transaction makes the empty-child check part of the same serializable operation as parent deletion. If any matching child exists, finalization is refused.
3. If the parent exists, the transaction verifies the same owner, `lifecycle: deleting`, and `deleteOperationId`, and requires that no receipt exists at all for this operation ID. It then creates the server-owned receipt and deletes the parent in that same transaction. If the parent is already absent, it returns idempotent success only if the existing receipt at the deterministic operation path matches the authenticated UID and remote Vehicle ID; otherwise it returns a missing-parent or receipt-collision conflict. A receipt is never overwritten.
4. Only after the callable reports success does the client durably acknowledge the outbox operation in Dexie. Local acknowledgement is idempotent and cannot remove unrelated operations.

If the parent is present but the reservation does not match, block rather than deleting it. The worker must never finalize a different operation's reservation.

The child drain and parent deletion are not one distributed transaction. Safety depends on the durable parent fence, Rules rejecting every client child create/update after reservation, re-query-on-retry, and a trusted finalizer. Child deletes are monotonic. This proof is valid only if every privileged server writer performs the parent read and child write in one Firestore transaction, so it serializes against reservation; Admin SDK writes bypass Rules and are explicitly in scope for the implementation audit. The finalizer re-reads and verifies the reservation transactionally before deleting the parent.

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
8. Vehicle-bound child create/update after reservation are rejected in every in-scope collection, including Vehicle-scoped reminder types; user-wide reminder types without `vehicleId` remain unaffected.
9. A child write racing reservation has only two valid outcomes: it commits before reservation and is later removed, or it is rejected after reservation.
10. Ordinary child delete by the owner remains allowed while the parent is active; cascade child deletes are allowed while it is deleting; unauthorized deletes are rejected in both states.
11. Direct client parent deletion is rejected. The trusted finalizer refuses to delete a parent while any matching child remains.
12. After parent deletion, no child create/update can succeed for that Vehicle.
13. Rules require a string remote Vehicle ID for child create/update; the owner-scoped cascade still drains both string and numeric legacy `vehicleId` representations without broadening access.

### Cascade, retries, and crash recovery

14. More than 450 children in a collection are drained in multiple bounded batches.
15. Inject failure after a committed child batch; retry drains only the remaining matching documents.
16. Inject failure between collections; retry resumes by re-querying and completes all collections.
17. Inject failure after all children are deleted but before finalization; retry invokes the finalizer and deletes the parent.
18. The finalizer refuses to delete the parent if any matching child remains, including a child in a later collection.
19. Inject failure after parent deletion but before local acknowledgement; retry recognizes remote completion only through the matching receipt and acknowledges exactly once.
20. A reused operation ID with a receipt for a different UID or Vehicle is a hard conflict; no receipt is overwritten or treated as success.
21. A privileged Admin SDK child writer racing reservation either commits before the reservation or aborts/rejects after it; it cannot commit a child after the fence.
22. A child operation pending before delete is ordered ahead of the parent delete; a blocked dependency prevents deletion from starting.
23. Two concurrent delete requests with different operation IDs produce one reservation owner and one recoverable conflict.
24. Repeated retries do not delete records belonging to another UID or another Vehicle.

### Local atomicity and account recovery

25. Child mutation racing local Vehicle delete cannot commit an orphaned child/outbox operation after the delete transaction commits.
26. Failure during local receipt-photo cleanup rolls back the Vehicle delete intent and the entire local cascade, preserving the existing regression.
27. Sign-out/account switch never replays the operation under another UID; signing back into the original UID can resume.
28. Parent reservation remains durable across app reload and browser restart; no timeout clears it.

## 7. Rollout and stop conditions

Rollout order:

1. Freeze this wire contract and inventory all client and privileged server writers, including legacy `oilChanges` and numeric `vehicleId` records.
2. Add the Functions package/runtime and Auth, Firestore, and Functions Emulator coverage for both callable APIs. Prove reservation authorization/idempotency/revision behavior and finalizer authorization, empty-child enforcement, and atomic receipt + parent deletion.
3. Add Firestore Rules tests for every Vehicle and child write path, including scoped versus user-wide reminder types, legacy documents, admin behavior, and string/numeric compatibility. Keep replay disabled.
4. Implement local child-mutation parent checks and complete delete dependency capture in Dexie transactions.
5. Implement reservation, bounded child drain, trusted finalization, retry, and durable acknowledgement behind a disabled replay flag.
6. Run crash-injection, concurrent-write, and account-isolation tests against Firebase Emulators.
7. Decide the minimum supported client version and a migration/backfill plan for legacy child references; deploy compatible clients and Rules in a controlled sequence.
8. Only then enable Vehicle delete replay for a limited test cohort; do not switch Vehicle UI reads to Dexie as an implicit side effect.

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

## 9. Decision record

The following contract decisions are now fixed for implementation; they do not authorize production rollout or replay:

1. **Lifecycle:** `active` → `deleting` → parent absent. A missing lifecycle field is treated as `active` only for legacy parent documents. Unknown values fail closed. There is no timeout, automatic un-fencing, or implicit cancellation.
2. **Reservation ownership:** `reserveVehicleDelete` is an authenticated callable backend operation. The UID comes from verified auth context, never from request data. Reservation is a Firestore transaction guarded by owner, operation ID, and captured base revision. The same operation ID is idempotent; a different ID cannot take over.
3. **Revision:** the reservation increments the current revision exactly once. Missing revision means 0, consistent with the existing Vehicle revision contract. A stale `baseRevision` blocks before any child deletion. Repeating the same reservation does not increment again.
4. **Wire fields:** new Vehicles use `lifecycle: active`; reserved Vehicles use `lifecycle`, `deleteOperationId`, server-generated `deleteRequestedAt`, and incremented `revision`. Clients cannot mutate reservation fields.
5. **Child fence:** every vehicle-bound child create/update requires a string remote Vehicle document ID, matching owner, and active parent. `userId` and `vehicleId` are immutable. User-wide reminder types without `vehicleId` are not Vehicle children. Legacy numeric child references are deletion-compatible but cannot be newly written/updated under the fence until explicitly backfilled or quarantined.
6. **Collections:** the remote delete compatibility set remains `oilChanges`, `maintenanceRecords`, `reminderTypes` (only Vehicle-scoped rows), `inspectionChecklistStates`, `inspectionLogs`, and `vehicleDocuments`. Fuel, Parts, and receipt-photo blobs remain local-only.
7. **Rules:** direct client parent deletion is denied for owners and admins. Admin status does not bypass lifecycle checks. Owner child deletes may proceed in either active or deleting state; child create/update after reservation is denied. Server writers must implement the same fence because Admin SDK bypasses Rules.
8. **Finalization:** `finalizeVehicleDelete` is an authenticated callable. It verifies the reservation and empty child set, then atomically writes a server-owned receipt and deletes the parent. Receipt path is `vehicleDeleteReceipts/{operationId}`; receipt fields are `operationId`, `userId`, `vehicleId`, and server-generated `completedAt`. Receipts are immutable and client read/write is denied by Rules. An absent parent is success only with an exact matching receipt.
9. **Ordering:** the Vehicle delete operation depends on every earlier non-acknowledged operation for the Vehicle and all in-scope Vehicle-bound children. A blocked dependency blocks deletion. No dependency is inferred from timestamps or display values.
10. **Rollout:** replay stays disabled until callable + Rules Emulator proof, legacy writer/reference inventory, client minimum-version decision, and controlled Rules rollout are complete.

**Implementation boundary after PR #111:** the repository contains the authenticated `reserveVehicleDelete` and `finalizeVehicleDelete` callable foundation plus Functions Emulator tests. This does not implement the client cascade worker, Firestore Rules fence, privileged child-writer inventory, rollout gates, or replay. Vehicle delete replay remains prohibited. The finalizer performs its six owner-and-Vehicle-scoped emptiness queries inside the same Firestore transaction that creates the receipt and deletes the parent; this is intentionally stronger than a preflight query followed by a separate transaction.

The contract is intentionally not an exactly-once or distributed-transaction claim. It specifies durable intent, at-least-once retry, idempotent server transitions, a Rules-enforced client write fence, and receipt-backed acknowledgement. Vehicle delete replay remains prohibited until the required Emulator proof and rollout gates pass.
