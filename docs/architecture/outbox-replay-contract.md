# Outbox replay contract

**Status:** Proposed replay contract with isolated Vehicle, Inspection, Maintenance Record, and custom Reminder Type adapters; no replay worker or delivery trigger is wired.
**Baseline:** `main` after PR #130 plus the custom Reminder Type adapter work in PR #131; see the entity adapter sections for isolated mutation implementations.
**Scope:** Deliver account-owned operations already persisted in `syncOutbox` by the signed-in IndexedDB providers.
**Non-goals:** Provider switching, remote reconciliation/read-model migration, attachment blob transfer, Fuel/Parts/legacy oil-change sync, Firebase Functions, and production deployment.

## 1. Current source facts

The current Dexie v13 schema defines:

- `syncOutbox` with an auto-increment `sequence`, unique `operationId`, account/entity/local/remote identity, operation type, immutable payload snapshot, optional `baseRevision`, dependency operation IDs, delivery status, attempt count, retry timestamps, acknowledgement metadata, and error/block metadata.
- Statuses: `pending`, `inFlight`, `blocked`, and `acknowledged`.
- Account/entity/local-ID/sequence, account/status/createdAt, and account/status/lease-expiry indexes.
- `syncIdentityMap` with unique account-scoped local and remote identity pairs.

The signed-in IndexedDB providers now journal the supported user mutations atomically with local changes. Parent and same-entity dependencies are persisted. Vehicle deletion persists one logical delete intent while preserving the atomic local Dexie cascade.

There is currently no replay worker consuming these operations. `SyncService` remains an initial migration and cloud-download service. Its pending-outbox guards prevent migration/cache replacement from silently overwriting unacknowledged work; they do not deliver that work.

## 2. Required invariants

1. **Account isolation:** A replay invocation receives the authenticated UID explicitly. It may read, claim, send, retry, block, or acknowledge only rows whose `userId` exactly matches that UID. Re-check the active authenticated UID immediately before each remote write and before persisting its result.
2. **Durable intent:** Never delete an operation merely because a request was attempted. Keep its payload and identity until the remote effect is acknowledged or a deliberate user-mediated resolution is implemented.
3. **At-least-once delivery:** Network ambiguity can cause a request to be repeated. Every adapter must make the remote effect idempotent using the persisted `remoteId` and operation semantics. Do not claim exactly-once delivery.
4. **Dependency ordering:** An operation is eligible only when every listed dependency exists for the same account and is `acknowledged`. Missing, foreign-account, blocked, or unresolved dependencies must not be treated as success.
5. **Per-entity ordering:** Do not send a later operation for the same account/entity/local ID while an earlier sequence remains unacknowledged. Preserve the dependency graph as well as sequence order.
6. **Parent-before-child:** Child operations may run only after the required Vehicle and custom reminder-type operations have been acknowledged. Never translate a local numeric Vehicle ID into a guessed remote ID during replay; use the persisted identity/payload.
7. **Acknowledgement:** Mark an operation `acknowledged` only after the adapter confirms the intended remote effect. Persist acknowledgement metadata and any resulting revision/identity changes durably.
8. **Fail closed:** Unknown entity types, malformed payloads, missing identity, invalid ownership, unresolved dependencies, and unsupported operation combinations must be blocked with a diagnostic reason, not silently skipped or rewritten.
9. **No local data loss:** Replay failure, permission denial, account switching, app restart, and partial batch failure must not clear local records or pending intent.
10. **No implicit rollout:** Implementing the worker must not switch UI reads/providers or deploy Firestore Rules/indexes. Those remain separate, explicitly reviewed rollout steps.
11. **Conflict recovery is a new intent:** A definitive revision conflict must never be retried by changing the old operation's base revision or payload. Recovery must fetch/materialize the current remote revision and create a new operation with a new operationId and an immutable payload; the original operation remains auditable.

## 3. Operation state machine

| Current state | Condition | Next state | Required behavior |
| --- | --- | --- | --- |
| pending | Due, dependencies acknowledged, account still active, claim acquired | inFlight | Claim atomically before network I/O |
| pending | Retry time is in the future | pending | Leave untouched |
| pending | Dependency is pending/inFlight | pending | Wait; do not send |
| pending | Dependency is blocked/missing/foreign | blocked | Persist actionable reason |
| inFlight | Remote effect confirmed | acknowledged | Persist acknowledgement and revision |
| inFlight | Definitive transient failure with confirmed no remote commit | pending | Increment attempt count and schedule bounded backoff |
| inFlight | Permission/validation/conflict/unsupported error | blocked | Preserve operation and explain why |
| inFlight | Request outcome is ambiguous or worker terminates | inFlight | Keep the durable operation and lease; do not guess whether the remote effect committed |
| inFlight | Lease expires | inFlight (new claim token) | Reclaim the same operation only after expiry; retry with the same operationId and remoteId, relying on adapter idempotency |
| blocked | No supported resolution action has run | blocked | Preserve the immutable operation and actionable reason; never auto-retry a definitive conflict |
| blocked | Explicit user-mediated rebase/discard succeeds and the blocked operation has no unresolved descendants | superseded (proposed terminal state) | Preserve the original operation ID/payload; record resolution metadata; any rebased intent is a new operation with a new ID and the latest observed base revision |

Dexie v13 now provides schema fields for a durable claim: `claimToken` (fencing token), `claimedAt`, and `leaseExpiresAt`, plus an account/status/lease-expiry index. This migration is schema-only and deliberately does not rewrite existing rows. Existing `inFlight` rows therefore remain unchanged and have no lease metadata; because no replay worker has existed before this schema, they are legacy unleased work, but a future worker must handle that state explicitly rather than assuming every `inFlight` row is safe to reset.

PR #123 implements atomic claims and fencing; PR #124 adds dependency eligibility and account-level single-flight. `renewOutboxClaim` extends only a still-live lease owned by the exact account and fencing token. It cannot resurrect an expired lease, and a delayed renewal cannot shorten an existing expiry. Claiming remains serialized per account in a Dexie read-write transaction; an expired operation must be reclaimed as the same operation before newer work proceeds. Separate accounts remain independent. A stale worker cannot renew or complete a claim after ownership changes.

### 3.1 Explicit conflict resolution (required before reusable-core extraction)

A blocked Vehicle revision conflict is durable user-action work, not a retry candidate. The worker must not silently change its baseRevision, payload, operation ID, or dependency list.

The supported recovery contract should provide two explicit user-mediated choices:

- **Discard local intent:** refresh/materialize the current remote Vehicle state locally, then mark the blocked operation as superseded. Do not delete its immutable payload or reuse its operation ID.
- **Rebase local intent:** refresh/materialize the current remote Vehicle state, let the user confirm or edit the desired local result, then append a new Vehicle update using a new operation ID and the latest remote revision. The old blocked operation remains preserved as superseded.

The resolution must be one Dexie transaction covering the local Vehicle state, identity-map revision watermark, old operation resolution metadata/status, and any newly appended operation. Before applying it, re-read the target operation and verify account, entity, local/remote identity, blocked status, and absence of unresolved descendant operations. If descendants exist, fail closed; do not implicitly discard or rewrite them. The remote snapshot must be fetched outside the Dexie transaction, then its revision and identity revalidated inside the transaction against the current identity-map state. A concurrent newer snapshot or another resolution attempt must cause a retry/reload, not a stale rebase.

The proposed terminal status is superseded; it is distinct from acknowledged because the original remote effect was not confirmed. It is terminal for same-entity sequence ordering, but it must not satisfy existing dependency edges as if the remote operation succeeded. New rebased work must not depend on the superseded operation. Retention/archival of superseded operation payloads remains a separate policy and must not be introduced as opportunistic cleanup.

Required adversarial coverage: duplicate resolution attempts, same-UID session change during refresh, remote revision advancing between refresh and local commit, an existing dependent operation, discard with no new operation, rebase with a fresh operation ID/base revision, and proof that the original operation payload is unchanged.

## 4. Scheduling and concurrency

- Trigger replay on authenticated app startup and browser `online`; do not rerun `performUserSignInSync` as a reconnect mechanism.
- Serialize replay for a given account across tabs. A Dexie transaction may protect an individual claim, but the implementation must prove that two tabs cannot concurrently deliver the same operation and that expired claims recover after termination.
- Process a bounded number of operations per pass to avoid monopolizing the main thread or Firestore connection.
- Select only due `pending` rows for the authenticated account. Use sequence/dependency checks before claiming.
- Do not hold a Dexie transaction open across Firestore network I/O. Claim transaction, remote call, then result transaction.
- Use bounded exponential backoff with jitter for transient failures; cap the delay and retain `nextAttemptAt`. Define retryable error codes explicitly in tests rather than treating every exception as transient.
- Stop initiating new work promptly when auth changes, the account signs out, or connectivity is lost. While a request is active, renew its lease before expiry only while the same account remains authenticated and the worker still owns the claim. If the request outcome is ambiguous, do not mark it acknowledged or reset it to pending based on a timeout alone: let the lease expire, reclaim the same operation, and retry only through an adapter with proven idempotency using the persisted operationId and remoteId. A stale worker must never renew or finish after its fencing token is replaced.

## 5. Remote adapter contract

The worker must dispatch to entity-specific adapters. It must not assume every entity can be handled by a generic `setDoc` or `deleteDoc`.

Each adapter must:

- Validate operation shape and payload before sending.
- Use the persisted `remoteId`, not a newly generated document ID.
- Verify owner and immutable parent references according to existing Firestore Rules.
- Define create/update/delete behavior and idempotent retry semantics.
- Return a structured acknowledgement (including remote revision where applicable), or a typed retryable/permanent/conflict failure.
- Never mutate the local entity payload to make an invalid operation pass.

### Vehicle

Vehicle create/update delivery is implemented as a typed, transaction-based adapter in `vehicleOutboxAdapter.ts`; Vehicle delete delivery is implemented separately in `vehicleDeleteOutboxAdapter.ts`. Neither adapter is wired to a worker.

- Create uses the persisted `remoteId` and starts at revision 1. The remote document stores immutable `createOperationId`; retry is acknowledged only when that receipt matches the same operation and owner. An occupied ID without the matching receipt fails closed.
- Update requires `baseRevision`, active lifecycle, and matching owner. The transaction increments revision exactly once and records `lastMutationOperationId` plus `lastMutationRevision`. A retry is acknowledged only when the same operation receipt is present at its expected resulting revision; otherwise stale bases raise `VehicleRevisionConflictError`.
- These receipt fields are additive Vehicle metadata. The Rules in this branch validate the create receipt, keep `createOperationId` unchanged, and require any changed update receipt to match the new revision. Existing non-outbox writes may leave receipt metadata unchanged. The Rules source change is not deployed by this PR.
- Queued local Vehicle updates project their base revision from the last acknowledged revision (or pending create revision 1) plus earlier unresolved update intents. Their persisted dependency edges ensure the projected revisions are delivered in sequence.
- The receipt scheme relies on per-account single-flight delivery and dependency ordering. Do not bypass those gates or use this adapter for arbitrary concurrent writes.

- Create must write the persisted remote document ID with `revision: 1` and `lifecycle: 'active'`.
- Update must use a Firestore transaction and the persisted `baseRevision`; a stale revision must become an explicit conflict/blocked state, not last-write-wins.
- Delete must use the accepted client tombstone contract in `vehicle-delete-fence-contract.md`: reserve `active → deleting` with the **outbox operation's persisted `operationId`** as `deleteOperationId`, then drain child collections in bounded batches and re-query. Do not generate a new tombstone operation ID on retry; the same outbox operation must resume the existing tombstone. Retain the parent tombstone permanently. Never physically delete the remote Vehicle.
- `vehicleDeleteOutboxAdapter.ts` implements this isolated delete delivery: it validates the persisted operation and base revision, reserves the tombstone transactionally with the same operation ID, resumes only a tombstone owned by that exact operation, drains all six owner-scoped child collections in batches of at most 450, and acknowledges only after re-query confirms they are empty. A missing parent, foreign owner, different tombstone operation ID, unsupported lifecycle, or stale base revision fails closed. The parent is never physically deleted.
- The local Vehicle delete intent projects its `baseRevision` through all earlier unresolved Vehicle updates (and a pending create baseline), so the delete's expected revision matches the ordered remote history.
- Child writes must not overtake a pending Vehicle delete. The existing dependency edges are part of this safety fence.

### Inspection checklist state and logs

`inspectionOutboxAdapter.ts` implements isolated delivery for the two journaled Inspection entities; it is not wired to a replay worker.

- Checklist state uses the deterministic persisted remote ID `<userId>_<remoteVehicleId>` and is an **upsert-like** entity. Create/update both replace the complete `checkedItems` map (not a recursive map merge) when its `updatedAt` is newer than the remote state; a missing document is created even for an update intent. Existing owner/Vehicle identity is immutable, unrelated fields and any existing `createOperationId` are preserved, and create/update receipts are recorded. A retry with an older or equal timestamp is acknowledged as superseded and cannot overwrite a newer remote state. Exact operation receipts are checked before timestamp comparison.
- Checklist delete uses the persisted remote ID and Vehicle parent from the outbox payload. Its durable `createdAt` is the delete ordering timestamp. It writes a timestamped `isDeleted` tombstone with `checkedItems: {}` instead of physically deleting the deterministic document. Tombstone and upsert writes use an explicit field mask so old map entries cannot survive or reappear. An older create/update retry observes that tombstone and cannot resurrect the state; a delete retry is acknowledged by its mutation receipt. If a newer checklist exists, the old delete is acknowledged as superseded rather than deleting it. A later update with a newer timestamp clears the tombstone. If the parent Vehicle is already reserved for deletion, the checklist delete is acknowledged without creating a child tombstone; Vehicle child-drain owns cleanup. Logs retain physical delete semantics because they are immutable.
- The online Firestore checklist provider mirrors successful writes/deletes into the same-device Dexie checklist cache and preserves the deterministic checklist identity mapping. Online writes replace the `checkedItems` map; online deletes write tombstones with an empty map, and listeners present tombstones to the UI as an absent checklist. Cloud download skips tombstones, while initial migration explicitly clears the tombstone flag. This allows a later offline edit to be journaled against an existing cloud identity; it does not switch the provider or enable a replay worker.
- Inspection log create uses its persisted UUID as the document ID and records a create receipt. An occupied ID without the matching receipt fails closed. Log updates are unsupported because the local provider exposes create/delete only.
- Inspection log delete verifies the owner and immutable Vehicle parent before deletion; a retry is acknowledged only after a read confirms absence.
- Both entity types require the persisted remote Vehicle ID; no local numeric ID is translated or guessed during replay. Firestore Rules now permit authenticated reads of missing deterministic Inspection IDs (no data is disclosed), while existing documents remain owner/admin-only; create receipts are immutable on updates. These Rules are tested against the Emulator. Operational note: the post-merge Actions workflow run #200 deployed the `main` Rules and indexes to production project `oil-change-reminder-999f4` on 2026-12-27, contrary to the separately agreed no-deploy boundary. No rollback has been performed; PR #130 removes the automatic Rules/indexes step from future Hosting pushes.

### Maintenance records

`maintenanceRecordOutboxAdapter.ts` implements isolated, transaction-based delivery for the create/update/delete operations journaled by the IndexedDB Maintenance Record provider. It is not wired to a replay worker.

- Create uses the persisted `remoteId`, requires the persisted remote Vehicle ID and reminder-type ID, verifies the active Vehicle owner and any custom reminder-type owner/Vehicle association, then writes revision 1 with immutable `createOperationId` and mutation receipt fields. An occupied document ID without the matching receipt fails closed.
- Update requires `baseRevision`, the same account and immutable Vehicle parent, an active Vehicle, and a valid custom reminder-type association. It increments the revision exactly once and records `lastMutationOperationId` plus `lastMutationRevision`. A retry is acknowledged only when that exact operation receipt is present at the expected resulting revision; stale bases raise `MaintenanceRecordRevisionConflictError`.
- Delete is a revisioned soft tombstone. It requires the persisted Vehicle ID and `baseRevision`, checks owner/parent identity, increments the revision, and records the mutation receipt. Repeated deletes acknowledge a terminal tombstone. If the parent Vehicle is already reserved as `deleting`, its child-drain phase owns cleanup; the adapter does not race the cascade or create a replacement child.
- Transient Firestore failures are classified separately from permanent validation errors and revision/ownership conflicts. The adapter never claims an outbox row, retries by itself, or starts a replay loop.
- The emulator test verifies create/update/delete revisions, exact-operation retry acknowledgement, stale revision conflict, and retained tombstone state.

### Custom Reminder Types

`reminderTypeOutboxAdapter.ts` implements isolated transaction-based delivery for the create/update/delete operations journaled by the IndexedDB Reminder Type provider. It is not wired to a replay worker.

- Create uses the persisted remote ID and writes immutable `createOperationId` plus `lastMutationOperationId` receipts. An occupied ID without the matching owner-scoped create receipt fails closed.
- Update requires an existing owner-matched document and preserves its immutable Vehicle parent and create receipt. The mutation receipt acknowledges an exact retry; updates cannot create missing documents.
- User-wide custom types omit `vehicleId`; Vehicle-scoped types require a persisted remote Vehicle ID and an active parent. The adapter does not infer or translate local Vehicle IDs.
- Delete is owner-scoped and physically removes the custom type. A retry after confirmed absence is acknowledged. If the parent Vehicle is already reserved as `deleting`, the parent child-drain owns cleanup and the adapter acknowledges without racing it.
- Transient Firestore errors are classified separately from permanent validation errors and ownership/dependency conflicts. The adapter does not claim outbox rows, retry itself, or activate replay.

### Vehicle Documents

`vehicleDocumentOutboxAdapter.ts` implements isolated transaction-based delivery for the create/update/delete operations journaled by the IndexedDB Vehicle Document provider. It is not wired to a replay worker.

- Create uses the persisted remote ID, validates the active owner-matched Vehicle parent, and writes immutable `createOperationId` plus `lastMutationOperationId` receipts. An occupied ID without the matching owner-scoped create receipt fails closed.
- Update requires an existing owner-matched document and immutable Vehicle parent, validates the active parent, preserves the original create receipt, and records `lastMutationOperationId`. Exact retries are acknowledged only while that operation remains the latest mutation; per-entity dependency ordering is therefore mandatory.
- Delete writes an `isDeleted: true` tombstone and mutation receipt instead of physically deleting the document. This gives retries a durable proof of the exact delete operation. The Firestore Vehicle Document provider hides tombstones from normal UI results.
- If the parent Vehicle is already reserved as `deleting`, its child-drain phase owns cleanup. The adapter acknowledges child delete intents without racing the cascade and rejects creates/updates.
- Missing remote documents for update/delete while the parent remains active are conflicts, not assumed successes. If the parent is deleting, the parent cascade is the authority for cleanup.
- Transient Firestore failures are classified separately from permanent validation errors and ownership/dependency conflicts. The adapter never claims outbox rows, retries itself, or starts a replay loop.
- Receipt photo references may remain as metadata in the payload, but receipt photo blobs are not uploaded/downloaded by this adapter. Attachment transfer remains out of scope.

## 6. Reconciliation and provider boundary

This worker delivers mutations; it does not by itself make provider switching safe.

- Do not clear or replace account-local Dexie rows while any relevant operation is pending, inFlight, or blocked.
- Do not switch a signed-in user from IndexedDB to a Firestore-only UI view merely because the browser is online.
- Do not remove acknowledged identity mappings needed by later updates/deletes.
- Remote changes from another device need a separate reconciliation/conflict policy. Do not silently overwrite local pending mutations.
- Receipt-photo references in payloads are metadata only. Blob upload/download remains explicitly out of scope; UI and copy must not imply cross-device photo backup.

## 7. Required test matrix before enabling replay

### Unit tests

- Eligibility: due/not-due, dependency pending/acknowledged/blocked/missing/foreign, same-entity sequence ordering.
- Atomic claim: concurrent workers/tabs cannot claim and send the same operation simultaneously.
- Lease: worker crash, stale lease reclamation, live lease protection, renewal ownership, exact-expiry boundary, no shortening/resurrection, clock boundary behavior.
- Account switch/sign-out before claim, between claim and request, and before acknowledgement.
- Typed transient vs permanent vs conflict errors; bounded backoff and attempt metadata.
- Idempotent create/update/delete retry using the same remote ID and operation ID.
- Unknown entity/operation/payload fails closed.
- Partial remote success followed by local acknowledgement failure is safely retried.

### Firebase Emulator tests

- Owner-only writes and cross-account denial for every adapter.
- Vehicle revision create/update and stale revision conflict.
- Vehicle tombstone reservation, child-write fence, bounded cascade, retry after interrupted cleanup, and retained parent.
- Parent/custom reminder-type dependency ordering.
- Repeated replay does not duplicate remote documents or resurrect deleted data.
- A blocked operation does not cause dependent operations to be delivered.

### Browser/IndexedDB tests

- Real Dexie transaction claim and lease behavior across two browser contexts.
- App reload/close while a request is in flight, then recovery and idempotent replay.
- Offline create/update/delete, reconnect, reload, and verify authoritative Firestore state.
- Multiple dependent records for one Vehicle preserve references and order.
- Account A pending work is never visible or delivered while account B is active.
- Partial failure leaves local rows and durable operations recoverable.
- Mobile Safari/PWA background/foreground lifecycle remains a separate release gate.

## 8. Implementation sequence

1. Add the lease/claim schema and migration with real IndexedDB upgrade/rollback tests.
2. Implement a pure eligibility/dependency selector and unit tests.
3. Implement transactionally safe claim, lease renewal/recovery, and per-account serialization.
4. Implement typed entity adapters, starting with Vehicle create/update and its revision contract; implement Vehicle delete only through the tombstone cascade.
5. Add remaining entity adapters and emulator authorization/idempotency tests.
6. Wire startup/reconnect triggers without changing provider selection.
7. Run browser-level offline/reconnect and account-isolation tests against Firebase Emulators.
8. Review all CI steps and the exact PR head. Keep replay behind a deliberate enablement gate until all tests and the mobile/PWA smoke test pass.

## 9. Merge and rollout gates

The replay worker is not ready to enable until every supported entity write path is accounted for, lease recovery and cross-tab serialization are proven, all adapter tests pass against Firebase Emulators, the browser test proves cloud delivery and account isolation, and the final source/diff review confirms no provider-switch or deployment side effects.

A source merge is not production deployment approval. Do not deploy Firestore Rules or publish a frontend that assumes new Rules until the compatibility and minimum-supported-client plan is separately approved.
