# Entity Sync Inventory and Offline Sync Core Boundary

**Status:** ReminderType convergence findings from PRs #201–#205 are reconciled. First-pass audit of the eight IndexedDB entity providers is recorded in section 11; repository-wide caller/system-writer and destructive cache-replacement audit remain open.
**Baseline:** `main` at `61d300b8adb023c9a92aba8a065fdd423d654604` (merge of PR #205, 2027-01-02).
**Purpose:** Classify each persisted entity by local mutation, durable intent, remote delivery, snapshot reconciliation, domain policy, and verification evidence before defining the portable Offline Sync Core.
**Relationship:** Complements `offline-sync-invariants.md`, `outbox-replay-contract.md`, and `portable-offline-sync-core-adr.md`. It does not supersede their contracts.

## 1. Audit rules and status vocabulary

This inventory distinguishes code presence from end-to-end proof:

- **Implemented:** a source path exists for the capability.
- **Covered:** a named automated test exercises the capability. This does not imply every caller or lifecycle permutation is covered.
- **Partial / gap:** a path exists, but another supported path bypasses it, or a required lifecycle boundary is not yet demonstrated.
- **Not applicable:** the concern is deliberately handled by a separate subsystem or is not part of this entity's contract.
- **Unproven:** this source audit did not establish the behavior. Do not infer correctness from a file or adapter existing.

The audit is source-based. It is not a dynamic trace of every UI caller, a production telemetry review, a mobile Safari/PWA smoke test, or a second-application portability proof.

## 2. Current entity inventory

| Entity / aggregate | Local mutation and identity | Durable delivery | Cloud → Dexie reconciliation | Current assessment |
|---|---|---|---|---|
| Vehicle | `IndexedDBVehicleProvider`; authenticated create/update/delete persist local row, identity and outbox intent. Numeric local key maps to remote document ID. | `vehicleOutboxAdapter` and separate `vehicleDeleteOutboxAdapter`; revisioned writes, immutable operation receipts, retained deleting parent and child drain. | `FirestoreVehicleProvider` is a one-way server snapshot source; `vehicleSnapshotReconciliation` materializes owner-scoped state and protects pending intent/tombstones. | **Implemented and broadly covered.** Vehicle parent lifecycle/cascade and revision policy are application-specific, not core behavior. |
| Maintenance Record | `IndexedDBMaintenanceRecordProvider`; local mutation + identity/outbox; vehicle and reminder-type dependencies; photo job intents are written with owning record transaction. Numeric local key maps to remote ID. | `maintenanceRecordOutboxAdapter`; revision/baseRevision, operation receipts, tombstone delete, parent and custom reminder validation. | `FirestoreMaintenanceRecordProvider` is used as a one-way cloud mirror; snapshot materialization is delegated to `maintenanceRecordSnapshotReconciliation`. | **Implemented and broadly covered.** Revision/conflict, reminder dependency, and attachment-reference policy stay in the app. |
| Custom ReminderType | `IndexedDBReminderTypeProvider` is the sole UI CRUD provider; authenticated create/update/delete atomically persist the local row, identity and outbox intent. Local string key maps to remote document ID. | `reminderTypeOutboxAdapter` handles create/update/delete and user-wide vs Vehicle-scoped dependencies with remote mutation receipts. | `FirestoreReminderTypeSnapshotProvider` is inbound-only; complete server-confirmed snapshots reconcile remote hard-deletes, preserve rows protected by unresolved local intent, and fence stale auth-session callbacks/transactions. | **Implemented and covered for the PR #201–#203 convergence findings.** Remaining unproven: child-before-parent Vehicle identity arrival and complete repository-wide caller/system-writer coverage. |
| Inspection Checklist State | `IndexedDBInspectionProvider`; authenticated save/clear writes local state and corresponding outbox intent in a Dexie transaction. Vehicle reference is translated through identity map. | `inspectionOutboxAdapter`; checklist upsert/delete semantics and dependencies are distinct from log semantics. | `inspectionSnapshotSync` listens to complete server-confirmed owner snapshots; `inspectionSnapshotReconciliation` protects unresolved intent and handles absence provenance/timestamp ordering. | **Implemented and covered.** Checklist state is a per-Vehicle state document, not an append-only event ledger. Preserve its timestamp/tombstone contract. |
| Inspection Log | Same provider, separate create/delete mutation path and stable string identity. | `inspectionOutboxAdapter`; server tombstone and watermark semantics prevent a later active snapshot from reversing an authoritative delete. | Shared Inspection snapshot listener/reconciler; malformed documents must not be treated as absence. | **Implemented and covered.** Log is historical record semantics; do not collapse it into checklist-state behavior. |
| Vehicle Document | `IndexedDBVehicleDocumentProvider`; Dexie-first CRUD with identity/outbox; vehicle parent dependency. | `vehicleDocumentOutboxAdapter`; revision/receipt/tombstone and parent-delete fence. | `vehicleDocumentSnapshotSync` plus `vehicleDocumentSnapshotReconciliation`; complete server snapshots, monotonic revision watermarks, parent validation. | **Implemented and covered.** Receipt-photo metadata may be present, but the bytes are not transferred by this adapter. |
| Fuel Record | `IndexedDBFuelRecordProvider`; atomic local create/delete, stable UUID identity and outbox; Vehicle-scoped. | `fuelRecordOutboxAdapter`; revisioned tombstone, owner/parent validation and idempotent receipt. | `fuelRecordSnapshotSync` plus `fuelRecordSnapshotReconciliation`; account runtime subscription. | **Implemented and covered by dedicated IndexedDB/Emulator tests.** Fuel history remains an app-owned entity with Vehicle parent semantics. |
| Part | `IndexedDBPartProvider`; atomic local create/update/absolute quantity adjustment/delete, identity/outbox; may be Vehicle-scoped or account-wide. | `partOutboxAdapter`; baseRevision and absolute target quantity; stale concurrent writes become conflicts, not replayed increments. | `partSnapshotSync` plus `partSnapshotReconciliation`; account runtime subscription and parent identity validation for Vehicle-scoped rows. | **Implemented and covered by dedicated IndexedDB/Emulator tests.** Inventory quantity/conflict policy is domain-owned; it must not be generalized as a blind counter increment. |
| Legacy Oil Change | `IndexedDBOilChangeProvider`; Dexie-first CRUD, numeric local IDs retained, explicit identity-map remote IDs and outbox. | `oilChangeOutboxAdapter`; revisioned operation contract and distinct `oilChanges` collection. | `oilChangeSnapshotSync` plus `oilChangeSnapshotReconciliation`; account runtime subscription. | **Implemented and covered.** Remains a distinct legacy entity; no silent conversion into Maintenance Records. Device-local history requires explicit ownership claim. |

### Assessment boundary

“Implemented and covered” means the current integration has provider/adapter/reconciliation paths and corresponding tests in the repository. It does not mean all production UI call sites have been dynamically traced, every mobile lifecycle has been exercised, or the code is already a reusable package.

## 3. Separate persistence and synchronization subsystems

### Receipt photos — separate attachment lifecycle

Receipt-photo blobs are not ordinary outbox payloads and must remain outside the generic JSON operation envelope.

- Blob bytes live in the local `receiptPhotos` table.
- `receiptPhotoJobs` stores durable upload/delete work, with its own job identity, lease, retry and claim lifecycle.
- `receiptPhotoWorker` coordinates local jobs with Firestore receipt-photo intents and Firebase Storage operations.
- Maintenance Record and Vehicle Document operations may carry photo-reference metadata; that metadata alone does not prove cross-device blob availability.
- The attachment worker has separate ownership/session fencing and reconciliation tests.

**Core relationship:** attachment transfer may reuse generic identity, session, retry, lease, idempotency and diagnostics capabilities, but blob storage, upload/download, reference ownership and cleanup remain a separate application/infrastructure capability.

### System writes — not user-intent CRUD

These workflows mutate Dexie but must not be automatically journaled as ordinary user operations:

- Ownership claim and recovery: `claimUnclaimedLocalData`, `claimLegacyDataForReturningAccount`.
- Cloud materialization and cache replacement: `downloadCloudDataToLocal`, `clearLocalData`.
- Historical data migration and default reminder seeding.
- Dexie schema upgrades.

They require explicit transaction, account-scope and pending-intent protections. A generic table-write interceptor would incorrectly turn materialization, ownership backfills and schema migration into user operations. Before enabling any new entity, audit the exact callers and verify cache replacement cannot erase unresolved outbox intent.

## 4. Cross-cutting protocol already present in the Oil Reminder integration

The following mechanisms are present in the current implementation and are candidates for a portable protocol, subject to contract extraction and tests:

| Concern | Current implementation | Core candidate? | Notes |
|---|---|---|---|
| Operation envelope | `SyncOutboxEntry` in `localDb.ts` | Yes | Versioned immutable intent/payload fingerprint should be made explicit in the portable contract; current schema is Dexie-specific. |
| Operation lifecycle | pending, inFlight, blocked, acknowledged, superseded | Yes | Keep transport-independent states and explicit transitions; entity-specific resolution remains policy. |
| Eligibility | `outboxEligibility.ts` | Yes | Same-aggregate sequence and explicit operation dependencies are generic scheduling rules. |
| Claim/lease fencing | `outboxLease.ts` | Yes | The atomic storage implementation is a port adapter; compare-and-set ownership/token/expiry semantics belong in the protocol. |
| Bounded replay | `syncOutboxWorker.ts` | Yes | Bounded execution and follow-up scheduling are generic; current worker directly imports Firebase, Dexie and entity adapters. |
| Retry and failure classification | `syncOutboxWorker.ts` | Partly | Backoff and typed outcomes can be generic; Firebase error-code mapping belongs in the Firestore integration. |
| Session fencing | `authSession.ts` + worker | Yes | Core should consume a SessionProvider capability/generation, not import Firebase Auth or assume UID alone identifies a session. |
| Remote idempotency | Entity adapters and immutable receipts | Contract only | Core requires stable operation identity and a receipt contract; receipt document layout and validation are transport/application-owned. |
| Diagnostics | Worker result counters and persisted error fields | Partly | Define structured redacted events; do not move app logs or payloads into a generic core unchanged. |
| Contract/fault tests | Entity-specific tests and reference model | Yes | A reusable adapter contract suite is not yet established as an independent portable test package. |

## 5. Application policies that must stay outside the core

The following are not generic sync-engine responsibilities:

- Aggregate/entity schemas, payload validation and authorization expectations.
- Local-to-remote identity mapping and legacy identity recovery.
- Parent/child relationships, Vehicle deletion reservation, cascade and late-child fencing.
- Base revisions, mutation receipts, tombstone meaning and snapshot-absence provenance.
- Conflict classification and user-visible discard/rebase policy.
- ReminderType user-wide vs Vehicle-scoped behavior.
- Inspection checklist state vs Inspection Log semantics.
- Parts absolute quantity adjustment and stale revision policy.
- Legacy Oil Change preservation and explicit ownership claim.
- Receipt-photo reference and blob lifecycle.

The core must not contain names or branches for Vehicle, Fuel Record, Parts, Maintenance Record, Inspection, Firestore collections, Dexie tables, or restaurant-specific concepts.

## 6. Infrastructure capabilities to define as ports

The ADR's proposed ports remain the right direction. Define contracts from the current behavior rather than extracting the current files directly:

1. **OutboxStore:** append inside the caller's local transaction; scan eligible work; claim, renew, release, acknowledge, retry, block and resolve with compare-and-set fencing.
2. **SessionProvider:** principal/owner scope plus session generation; tenant and location scope must be distinct from actor identity and device identity.
3. **RemoteOperationAdapter:** typed delivery outcome — acknowledged receipt, retryable, ambiguous, conflict, or permanent rejection.
4. **ReceiptStore / idempotency:** immutable operation identity and payload fingerprint mapped to one owner-scoped logical remote effect.
5. **Clock and ID generator:** injectable deterministic implementations for tests.
6. **Scheduler/connectivity signal:** startup, reconnect, retry deadline and bounded continuation; scheduling is not the source of truth.
7. **Diagnostics sink:** structured, redacted lifecycle events.
8. **Local transaction boundary:** the application must atomically commit its domain mutation, identity mapping and outbox intent. Do not pretend the core can create a cross-database transaction.

The current implementation has one authenticated UID scope and an in-memory auth session generation. The ADR's restaurant portability requirement is broader: tenant/organization, location, actor, device and session must be modeled as distinct concepts where the consuming application requires them. Do not infer that a Firebase UID is a universal tenant or actor model.

## 7. Verified gaps and next gates

### G1 — Unify ReminderType mutation routing — resolved by PR #199

- `getReminderTypeProvider` now always returns `IndexedDBReminderTypeProvider`; connectivity no longer selects a Firestore CRUD provider.
- Firestore is split into `FirestoreReminderTypeSnapshotProvider`, an inbound-only source.
- Built-in default reminder types remain local definitions and are not enqueued.
- Evidence: `useReminderTypes.test.ts`, `ReminderTypeRepository.test.ts`, `FirestoreReminderTypeProvider.test.ts`, `IndexedDBReminderTypeProvider.outbox.test.ts`, and `tests/reminder-type-outbox-atomicity.spec.ts` cover routing, snapshot materialization, dependency handling, atomic local writes and rollback.
- This closes the provider-selection bypass, but does not by itself prove complete UI caller coverage or remote-delete/session convergence.

### G2 — Complete caller and system-writer audit

- Search all direct writes to each Dexie table, not just public hooks/providers.
- Trace UI and background callers for create/update/delete/import/bulk actions.
- Separately classify claim, recovery, cloud download, cache clear, migration, default seed and schema-upgrade writes.
- Verify every destructive cache path preserves or explicitly resolves pending operations.

### G3 — Normalize entity contracts without flattening domain semantics

- For each entity, document operation kinds, immutable payload fields, identity rules, dependency rules, revision/watermark, delete semantics, conflict outcomes and snapshot completeness requirements.
- Keep Checklist State and Inspection Log separate.
- Keep Parts quantity adjustment as absolute target + base revision.
- Keep legacy Oil Change separate from Maintenance Record.
- Keep Vehicle parent cascade and all child ownership rules in the application adapter.

### G4 — Prove reusable ports with the existing implementation

- Define port interfaces against observed production behavior.
- Build reusable adapter contract tests and run them against the current Dexie/Firestore integration.
- Add deterministic faults before send, after remote commit/before response, and after response/before local acknowledgement.
- Exercise separate browser contexts, same-UID re-login, account switch during request, queue beyond batch limit, expired lease and restart.
- Preserve current integration behavior during a one-operation-family-at-a-time strangler migration.

### G5 — Second-domain proof before public package maturity

- Prove a small restaurant vertical slice with tenant/location, actor, device and session separated.
- Model inventory as append-only business movements (receive, consume, waste, transfer, count adjustment), not generic quantity increments.
- Keep payment authorization/capture/refund outside generic offline replay unless a separate provider-specific idempotency and compliance contract is reviewed.
- Demonstrate a materially different local store or remote transport without adding application-specific branches to the core.

## 8. Extraction decision

**Do not extract a package yet.** PRs #201–#203 close the three audited ReminderType convergence findings (terminal `superseded` handling, remote hard-delete reconciliation, and auth-session-generation fencing), but the integration still lacks a demonstrated independent core boundary and reusable adapter contract suite. Prove child-before-parent identity convergence, complete the dynamic caller/system-writer and destructive cache-replacement audit, finalize per-entity contracts, and validate ports against the existing implementation before moving any engine code.

This inventory makes no runtime, schema, Firestore Rules, index, Storage, Hosting, production-data or deployment changes.

## 9. Post-PR #199 source audit (2027-01-02; historical, superseded by section 10)

**Baseline:** `main` at `6bfaa22e641b5b72192073183ba3410bcb8a2fe3`.
**Scope:** Rechecked the ReminderType path changed by PR #199 and reconciled its status with the existing entity inventory and invariant S17. This is source/test inspection, not a production trace or a full dynamic caller audit.

### ReminderType routing now aligned

- `useReminderTypes` constructs the local CRUD provider and a separate authenticated snapshot provider.
- `getReminderTypeProvider` always returns `IndexedDBReminderTypeProvider`; no online/offline branch remains.
- `ReminderTypeRepository` routes reads and CRUD to the local provider and starts Firestore snapshot ingestion separately.
- `FirestoreReminderTypeSnapshotProvider` writes observed server documents and identity mappings into Dexie in a transaction, while preserving rows with protected local intent.
- The account worker includes `reminderType` in its supported entity allowlist and dispatches to `deliverReminderTypeMutation`.

### Remaining ReminderType convergence findings

| Finding | Source evidence | Why it matters | Required proof/fix |
|---|---|---|---|
| Remote hard-delete is not materialized locally | `FirestoreReminderTypeSnapshotProvider.subscribeRemoteSnapshots` iterates `snapshot.docs` and calls `persistRemoteType`; it does not reconcile removed documents or complete-snapshot absence. The outbox adapter physically deletes the remote document. | A delete performed by another device can leave a stale custom ReminderType row in this device's Dexie cache. | Define safe removal semantics with pending-intent and identity checks; add two-client Emulator + real IndexedDB regression for remote delete, pending local update/delete, and reappearance/ordering. |
| Superseded intent still blocks snapshot replacement | The unresolved-operation filter in `persistRemoteType` excludes only `acknowledged`, while invariant S17 defines both `acknowledged` and `superseded` as terminal. | A superseded operation can keep a stale local row protected indefinitely, preventing authoritative cloud state from converging. | Exclude both terminal states and add a regression where only superseded operations exist before a newer server snapshot. |
| Snapshot materialization has no explicit session-generation fence | `authSession.ts` exposes a generation, but `FirestoreReminderTypeSnapshotProvider` does not capture/recheck it before or inside its Dexie transaction. | An asynchronous callback started in an earlier sign-in session is not explicitly prevented from materializing after sign-out or same-UID re-login. Owner scoping prevents writing under a different UID, but does not establish same-UID session isolation. | Capture the generation when subscribing and reject stale callbacks/transactions; test same-UID sign-out/sign-in and account A → B during delayed materialization. |
| Parent identity arrival ordering remains unproven | When the Vehicle identity is absent, the snapshot path retains the remote Vehicle ID. Existing tests cover an unmapped parent, but not guaranteed remapping after the parent identity arrives later without another ReminderType snapshot. | The local ReminderType may temporarily retain a remote parent ID instead of the Dexie Vehicle key. | Add a deterministic child-before-parent test and define a retry/reconciliation trigger when the parent identity becomes available. |

### Other entity families and scope caveat

The prior inventory's source-level classifications remain the starting point for Vehicle, Maintenance Record, Inspection Checklist State, Inspection Log, Vehicle Document, Fuel Record, Part and legacy Oil Change. Their existing adapters and tests are present on this baseline, but this refresh did not re-run a complete repository-wide dynamic trace of every UI, import, bulk, admin and system writer. Do not interpret the presence of an adapter or test as proof that every mutation caller uses it.

The separate receipt-photo job/blob lifecycle remains outside the generic JSON outbox. Fuel and Parts domain policies, Inspection state-vs-log semantics, legacy Oil Change identity, Vehicle cascade, and all parent/tombstone rules remain application-owned.

### Next audit gate

1. Close the three confirmed ReminderType snapshot gaps (remote deletion, terminal `superseded` handling, session-generation fencing) and test the parent-arrival ordering.
2. Complete a repository-wide caller/system-writer trace for every entity, including import/bulk/admin paths and destructive cache replacement with pending intent.
3. Reconcile per-entity operation, identity, dependency, revision/watermark, tombstone, conflict and snapshot-completeness contracts against ADR and invariant documents.
4. Only then define and run a reusable port contract suite against the existing Dexie/Firestore implementation.

This update changes documentation only; no runtime, schema, Rules, indexes, Storage, Hosting, or production data are changed.

## 10. Post-PR #202 / PR #203 ReminderType session-fencing audit (2027-01-02)

**Baseline:** `main` at `54bc0bd72f0f1842948fc43bc582fd810531b9aa` (PR #203).
**Scope:** Reconciles the historical post-#199 findings against merged PRs #201–#203. This remains source/test evidence, not a production telemetry review.

### Convergence findings

| Finding | Current status | Evidence / remaining gate |
|---|---|---|
| Remote hard-delete not reflected in Dexie | **Resolved by PR #202** | Complete server-confirmed snapshots remove mapped custom rows only when no unresolved local intent exists. Identity mappings are retained. Real-Dexie tests and two authenticated browser contexts against Firebase Emulator cover delete propagation and reappearance. |
| Terminal `superseded` intent blocks convergence | **Resolved by PR #201** | `acknowledged` and `superseded` are excluded from unresolved-intent protection; `pending`, `inFlight`, and `blocked` remain protective under S17. |
| Snapshot materialization lacks auth-session-generation fencing | **Resolved by PR #203** | Listener captures the generation at subscription; stale callbacks and queued work are rejected; session checks inside Dexie transactions abort stale materialization/reconciliation; unsubscribe also fences queued work. Unit regressions cover same-UID reauthentication, account switch/late callback, generation change during a Dexie write, and unsubscribe. PR CI #1315 passed 57/57 steps on head `c4ee34c370ca80c23260ea3b27750671e2bf6559`; PR merged as `54bc0bd72f0f1842948fc43bc582fd810531b9aa`. |
| ReminderType arrives before its Vehicle identity | **Unproven** | Current materialization can temporarily retain the remote Vehicle ID. A deterministic child-before-parent test and a defined retry/reconciliation trigger are still required. |

### Next gates

1. Prove child-before-parent identity arrival and define a bounded reconciliation trigger without introducing a generic cross-entity cascade into the core.
2. Complete the repository-wide direct-writer/system-writer audit and destructive cache-replacement audit.
3. Define reusable adapter contract tests against current Dexie/Firestore behavior before any package extraction.

**Extraction remains NO-GO.** This update records the current implementation boundary; it does not authorize package extraction or change schema, Firestore Rules, Storage, Hosting, or production data.


## 11. Post-PR #203 reconciliation (2027-01-02)

**Verified baseline:** merge commit `54bc0bd72f0f1842948fc43bc582fd810531b9aa`.

### Completed evidence

- PR #201: terminal `superseded` operations no longer protect stale local ReminderType rows from authoritative snapshot convergence.
- PR #202: complete server-confirmed Firestore snapshots reconcile remote hard-deletes while preserving unresolved local intent and stable identity mappings.
- PR #203: snapshot listeners and queued Dexie materialization are fenced by auth-session generation, including same-UID reauthentication, account switch, and unsubscribe.
- PR #203 Pull Request CI #1315 passed all 57 steps on head `c4ee34c370ca80c23260ea3b27750671e2bf6559`.
- Post-merge Deploy Firebase Hosting workflow #275 completed successfully on the merge commit. Its explicit **Verify deployment** step was skipped by workflow configuration; therefore deployment job success is confirmed, but independent post-deploy verification is not claimed.

### Remaining gates

1. **Child-before-parent:** prove a ReminderType snapshot arriving before its Vehicle identity is later reconciled without requiring another ReminderType snapshot. Specify the trigger and bounded retry/reconciliation semantics, then add deterministic real-IndexedDB and Emulator coverage.
2. **Caller/system-writer audit:** trace all direct Dexie writers and UI/background/import/bulk/admin call paths; classify claim/recovery, cloud materialization, cache clear, migration, default seeding and schema upgrade separately.
3. **Destructive cache replacement:** prove pending outbox intent cannot be erased or silently detached by account switching, cloud download, recovery or clear/reload workflows.
4. **Portable contract proof:** define reusable adapter contract tests from observed Dexie/Firestore behavior; do not extract production code until these gates are met.

**Extraction remains NO-GO.** This reconciliation changes documentation only and does not claim production telemetry coverage or an independent Hosting verification.


## 11. Post-PR #205 first-pass Dexie writer audit (2027-01-02)

**Baseline:** `main` at `61d300b8adb023c9a92aba8a065fdd423d654604`.
**Scope actually inspected:** the eight `src/services/providers/IndexedDB*Provider.ts` entity providers, relevant mutation methods, `localDb.ts` schema/migrations, `vehicleSnapshotReconciliation.ts`, and the outbox worker entry point. This is a source-level first pass, not yet a repository-wide write-site or UI/background caller audit.

### 11.1 Entity provider mutation paths

| Provider | Authenticated mutation path observed | Local-only path observed | First-pass assessment |
|---|---|---|---|
| Vehicle | create/update/delete use Dexie transactions. Create/update atomically write Vehicle + identity/outbox; delete atomically removes account-owned child rows and enqueues parent delete with pending parent/child operation dependencies. | `userId === 'local'` create writes Vehicle only; update writes Vehicle only; delete uses the same local cascade without remote outbox. | **Covered path present; caller and child-job lifecycle audit still open.** |
| Maintenance Record | create/update/delete transactions include record, Vehicle/reminder references, identity, outbox and receipt-photo job table. | create/update/delete write local record without sync intent; create/update/delete behavior must be understood as device-local mode. | **Atomic authenticated path present.** |
| Custom ReminderType | create/update/delete transactions include ReminderType, Vehicle dependency, identity and outbox. | Local-mode custom types write/delete directly; built-in types are not user CRUD. | **Atomic authenticated path present; snapshot/system writer paths audited separately.** |
| Inspection | Checklist save/clear and log create/delete each transact over the affected row, Vehicle, identity and outbox. | Local-mode checklist/log paths write local state without sync intent. | **Atomic authenticated path present; checklist state and log semantics remain distinct.** |
| Vehicle Document | create/update/delete transact over document, Vehicle, identity and outbox. | Local-mode document CRUD writes local rows without sync intent. | **Atomic authenticated path present.** |
| Fuel Record | create/delete transact over record, Vehicle, identity and outbox. | Local-mode create/delete writes local rows without sync intent. | **Atomic authenticated path present.** |
| Part | create/update/quantity-adjust/delete transact over Part, Vehicle, identity and outbox. Quantity adjustment delegates to the same update queue inside the transaction. | Local-mode create/update/quantity-adjust/delete writes local rows without sync intent. | **Atomic authenticated path present; absolute-target quantity + revision contract must remain domain-owned.** |
| Legacy Oil Change | create/update/delete transact over record, Vehicle, identity and outbox. | Local-mode CRUD writes local rows without sync intent. | **Atomic authenticated path present; legacy ownership/claim remains a separate system workflow.** |

The authenticated paths inspected generally follow the desired atomic pattern: domain row + identity mapping + durable outbox intent are committed in one Dexie transaction. The local-only `userId === 'local'` branches intentionally do not enqueue remote operations; this is not classified as a bug, but every caller must preserve the distinction between local-only and authenticated providers.

### 11.2 Confirmed transaction and ownership observations

- The Vehicle delete path performs its child-row cleanup and parent delete-intent append in one Dexie transaction. Child queries are account-filtered before removal; pending child operations are included as dependencies of the parent delete.
- Vehicle snapshot materialization is a system/cache write, not a user mutation. It uses a transaction over Vehicles, ReminderTypes, identity map and outbox, and its reconciliation logic protects unresolved intent before replacing rows.
- Schema upgrades include account-scoping migrations and a later child Vehicle-ID normalization migration. These are system writes and must not be treated as ordinary outbox mutations.
- The outbox worker reads and transitions durable intent; it is not a domain-table mutation entry point.
- The Part update helper writes the outbox entry and Part row in the caller's surrounding Dexie transaction; the helper must not be assessed in isolation.

### 11.3 Open audit questions — do not infer safety yet

1. **Caller coverage:** trace every UI hook, import, bulk action, background callback and test utility that invokes these providers or writes entity tables directly. Confirm authenticated screens never accidentally instantiate the `local` provider.
2. **System writers:** locate and trace ownership claim/recovery, cloud download/materialization, cache clear/replacement, default reminder seeding, historical migration and schema-upgrade call sites. Verify transaction boundaries and owner scope at each call site.
3. **Destructive cache replacement:** prove that clear/download/restore cannot erase pending, inFlight or blocked outbox intent, identity mappings needed for replay, or receipt-photo jobs/blobs still referenced by records.
4. **Vehicle cascade vs receipt-photo jobs — local blob safety addressed by PR #207; cloud cleanup remains open:** Vehicle cascade now includes `receiptPhotoJobs` in the same Dexie transaction and preserves a local blob while any account-owned upload job for that photo is not completed. This prevents pending, inFlight, and blocked upload work from being converted into a permanent `MissingReceiptPhotoBlobError`; completed uploads no longer need the local bytes, and photos still referenced by another local record remain untouched. Real-Dexie regression coverage exercises pending upload, active lease, shared reference, and completed upload. This is deliberately not a job cancellation: Firestore receipt-photo intents are immutable and their create Rules currently require a matching MaintenanceRecord mutation receipt, so the Vehicle cascade cannot safely mint a cloud delete intent under the existing contract. Consequently remote Storage cleanup for photos orphaned by Vehicle deletion remains an explicit follow-up; do not claim the cloud object is deleted.
5. **Direct table writes outside providers:** repository-wide search/index results were not available during this pass, so completeness of the write-site list is explicitly unproven.

### 11.4 Next verification gate

Continue G2 by obtaining a complete repository file/write-site inventory and tracing every direct write to each persisted Dexie table. For each system writer, record: caller, transaction tables, account predicate, pending-intent policy, identity-map behavior, receipt-photo job behavior, and rollback test. Add regression tests only for a demonstrated gap. Do not extract the core or change runtime behavior until this audit is complete.
