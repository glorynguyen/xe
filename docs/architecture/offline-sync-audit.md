# Offline-to-cloud synchronization audit

**Status:** Source-level audit and Vehicle caller/migration trace documented (PRs #92, #94, #95, #96, #100, #101); a Vehicle revision/conflict prototype includes an emulator contract test; the Vehicle delete-fence wire contract is finalized in PR #110. Outbox replay, delete-fence runtime implementation/proof, deployment compatibility, and mobile PWA lifecycle validation remain outstanding.
**Scope:** Signed-in users who create or change data while the app is offline.  
**Behavior change:** Vehicle writes now carry monotonic revisions and Firestore Rules require each create/update to satisfy the revision contract. This is not yet a production rollout recommendation; see the compatibility and delete-fencing constraints below.

## Executive summary

The current signed-in offline path can write user data to IndexedDB without a corresponding upload when connectivity returns.

This is not simply a missing retry around a Firestore request. The application deliberately switches between two independent persistence paths:

- Signed-in + online: Firestore providers.
- Signed-in + offline: IndexedDB providers.

The Firestore SDK is already configured with persistent local caching, but the provider factories bypass Firestore while `navigator.onLine` is false. The IndexedDB providers write directly to Dexie tables. Returning online changes the subscriptions/providers; it does not replay those IndexedDB mutations.

The initial sign-in migration is not an incremental sync mechanism. Once `migration_completed_<uid>` is true and no unclaimed legacy data is found, `performUserSignInSync` returns early. The app invokes that flow from the `user`-dependent effect in `App.tsx`, not from the browser's `online` event.

**Impact:** an offline-created or offline-edited record can remain on the device while the online Firestore view no longer shows it. A reload while online can produce the same result. The local record is not necessarily deleted, but it may be hidden by the provider switch and is not guaranteed to reach the cloud.

**Runtime evidence (PR #96):** The failure is now reproduced in Chromium against Firebase Auth and Firestore Emulators. The test creates a vehicle while offline, reconnects, waits for the Dashboard provider-switch loading cycle, verifies the vehicle is absent from the Firestore-backed UI before and after reload, confirms the authenticated owner-scoped Firestore query does not contain it, and confirms the row remains in IndexedDB. This proves the current failure mode; it does **not** prove that a future outbox/replay implementation works.

## Verified current behavior

### Provider selection and connectivity

The following factories choose Firestore only when a user exists and the browser is online:

- `getVehicleProvider`
- `getMaintenanceRecordProvider`
- `getOilChangeProvider`
- `getReminderTypeProvider`
- `getInspectionProvider`
- `getVehicleDocumentProvider`

Their hooks listen for `online` and `offline` events and recreate the provider. They do not call an incremental synchronization operation on reconnect.

## Agreed target architecture: Dexie-centric local-first

**Decision:** Move incrementally toward Dexie as the single local source of truth for UI reads and writes, both online and offline. Firestore becomes the remote replication target, not an alternate UI provider selected by `navigator.onLine`.

Target responsibilities:

- **React UI:** reads observable/query state from Dexie regardless of connectivity.
- **Domain/repository mutation APIs:** apply user mutations locally and atomically persist the corresponding identity/outbox intent.
- **Dexie:** owns the immediately visible local state, account-scoped identity mappings, and durable pending operations.
- **Sync worker:** delivers pending operations to Firestore with account guards, ordering, idempotency, retry, and explicit blocked/conflict states.
- **Remote reconciliation:** applies authorized Firestore changes back into Dexie without overwriting local pending mutations.
- **Firebase Auth / Firestore:** continue to provide authentication, authorization/security rules, and remote shared persistence.

This is a target, not the current implementation. Today the online path still uses Firestore providers and the offline path uses IndexedDB providers. Do not remove provider switching in a broad refactor. Migrate one entity at a time, prove local mutation + replay + remote reconciliation, then move that entity's UI reads to Dexie. Retire online/offline provider switching only after every supported path for that entity is covered and the transition has regression coverage.

**Why this direction:** connectivity should affect replication timing, not which persistence implementation the UI reads from. Keeping the UI on Dexie prevents an online transition from hiding locally committed data merely because Firestore has not received it yet.

**Non-goals:** This decision does not introduce CRDTs, distributed transactions, or an exactly-once delivery claim. The practical contract is durable local intent, at-least-once delivery, idempotent remote effects, and durable acknowledgement/reconciliation.

### Firestore persistence

`src/services/firebase.ts` initializes Firestore with `persistentLocalCache` and `persistentMultipleTabManager`.

That capability does not protect writes routed to the separate IndexedDB repositories. The offline path bypasses Firestore's local mutation queue.

### Sign-in migration

`App.tsx` calls `performUserSignInSync(user)` when the authenticated user changes.

When `migration_completed_<uid>` is true and there is no unclaimed local data, `performUserSignInSync` returns without comparing account-owned local rows with cloud rows. There is no equivalent online-event trigger in the inspected app flow.

### Current sync coverage

The account migration/download code handles:

- Vehicles
- Maintenance records
- Custom reminder types
- Inspection checklist state
- Inspection logs
- Vehicle documents

The following data is currently treated as device-local or legacy-only rather than part of the account sync contract:

- Fuel records
- Parts inventory
- Legacy oil-change rows (with a separate one-time Firestore oil-change-to-maintenance migration)

Do not silently expand this contract as part of an unrelated fix. Product behavior and user-facing copy must explicitly describe which data is cloud-backed.

## Data-integrity constraints discovered

### Local IDs are not cloud IDs

Local vehicles and maintenance records use Dexie auto-increment IDs. Firestore uses document IDs. During cloud download, the service creates new local IDs and keeps the cloud-to-local vehicle mapping only in memory for that download operation. The local vehicle row does not retain a durable Firestore document ID.

The initial legacy migration creates deterministic Firestore IDs from the local ID, but that does not solve identity for records downloaded from cloud and subsequently edited offline. A later migration could otherwise create a second cloud vehicle or fail to associate child records with the original cloud vehicle.

Reminder types and related records also need durable identity mapping. Inspection and document entities currently use a mixture of string IDs and vehicle references.

### Deletes need durable intent

IndexedDB providers hard-delete rows. There is no tombstone or mutation log for a delete. A future sync cannot infer that a cloud record should be deleted merely because it is absent from the local table.

### Parent/child relationships must be preserved

Maintenance records, reminder types, inspection state/logs, and vehicle documents can reference a vehicle. Upload must resolve the vehicle's cloud ID before writing dependent records. Vehicle deletion must not leave orphaned cloud records or accidentally delete another account's records.

### Existing migration is not a safe general-purpose merge

The current migration is designed for initial legacy migration and explicit keep-local/keep-cloud choices. It is not a per-record conflict resolver. The merge option is intentionally unavailable.

The migration field mapping also needs a completeness review before reuse: local vehicle and maintenance models contain fields beyond the subset currently copied by `performInitialMigration`. A sync implementation must preserve supported fields rather than silently dropping service-provider, warranty, vehicle-finance, odometer-estimation, or other persisted metadata.

### Attachments need a separate storage contract

Maintenance and vehicle-document rows can contain receipt-photo references, while the local database has a separate blob table. Syncing metadata alone is not sufficient to guarantee that the actual photo is available on another device. Attachment upload, download, retry, and cleanup need explicit treatment before claiming full cross-device sync.

## Recommended implementation sequence

Do not attempt a broad one-shot "upload everything in IndexedDB" patch.

### Phase 1 — Define durable identity and mutation semantics

1. Define which entities are cloud-backed and which remain device-local.
2. Add durable remote document IDs to local records (or an equivalent mapping table with account-scoped uniqueness).
3. Define an account-scoped outbox for create, update, and delete operations.
4. Write the entity change and its outbox entry in the same Dexie transaction.
5. Include stable operation IDs and idempotent remote document IDs so retries cannot create duplicates.
6. Record enough version/timestamp information to detect concurrent cloud changes.

### Phase 2 — Instrument every supported write path

Cover all create/update/delete paths, including direct Dexie hooks and repository providers. A partial outbox is unsafe because one uninstrumented path can still lose data.

Keep fuel, parts, and legacy oil-change behavior unchanged unless their product sync contract is explicitly expanded.

### Phase 3 — Replay safely

1. Replay only the currently authenticated account's operations.
2. Run on startup and reconnect; serialize replay per account.
3. Upload parent records before dependent records.
4. Retry transient failures with bounded backoff; retain failed operations and expose a recoverable status.
5. Never mark the queue clean until the server acknowledges the operation.
6. Do not discard local data on permission errors, account changes, or partial failures.

### Phase 4 — Resolve conflicts and attachments

Define a user-safe conflict policy for concurrent edits and deletes. Do not silently use last-write-wins until product requirements explicitly accept that behavior.

Implement receipt-photo blob upload and reference reconciliation as part of the supported attachment contract, or clearly label attachments as device-local.

### Phase 5 — Switch reads only after reconciliation

Do not switch the user to a cloud-only view while account-owned local mutations remain pending. The UI must distinguish local, syncing, synced, and failed states without implying that queued data is already backed up.

## Required regression matrix

Before merging a behavior-changing sync PR, cover at least:

- Offline create vehicle, reconnect, reload, and verify exactly one cloud vehicle.
- Offline create a vehicle and multiple dependent records; verify all cloud references resolve to the same vehicle.
- Offline update and delete existing cloud-backed records; verify the cloud reflects the intended operation.
- Offline checklist changes and inspection logs.
- Offline reminder-type create/update/delete and vehicle associations.
- Offline vehicle-document changes and receipt-photo behavior.
- App restart while offline, followed by reconnect.
- Repeated reconnect/retry and partial batch failure; verify idempotency.
- Sign out as account A and sign in as account B with pending account-A operations; verify no cross-account upload or display.
- Concurrent cloud edit while the device has pending local changes; verify the defined conflict behavior.
- Permission-denied and permanent validation failures; verify local data remains recoverable.
- Mobile Safari/PWA lifecycle, including background/foreground and network transitions.

## Merge gates

A behavior-changing implementation is not ready to merge until:

- Every supported write path is accounted for.
- Create/update/delete operations are durable and idempotent.
- Account isolation and parent/child references are tested.
- Partial failures never mark pending data as synced.
- CI passes on the exact latest PR head.
- A manual mobile/PWA offline-reconnect smoke test is completed.

This audit intentionally makes no production code changes. The next implementation PR should be scoped around the durable identity/outbox foundation, with migration and UI changes split into reviewable increments rather than hiding multiple risky concerns in one patch.


## Critical self-review: questions behind these decisions

This section deliberately challenges the audit's own conclusions. Answers distinguish source-code evidence from behavior that still requires runtime reproduction.

### 1. Is this a real defect, or did we infer it from provider structure?

**Answer:** The architectural gap is supported by source inspection and now reproduced by PR #96: signed-in offline factories select IndexedDB providers; those providers write directly to Dexie; reconnect rebuilds providers but does not replay those writes; and the sign-in migration can return early after its completion marker is set. The browser test verifies that the local row remains while the Firestore-backed UI and authenticated cloud query do not contain it. This confirms the failure mode in the emulator test environment; it is not a claim about a measured production incident, nor does it prove the future fix.

### 2. Why not simply keep using Firestore while offline?

**Answer:** Firestore persistent local caching is already configured and its SDK can queue writes that are sent through Firestore. However, our agreed target is not to route all writes through Firestore: it is to keep Dexie as the local source of truth for UI reads and writes, with Firestore as the remote replication target. That preserves local-first behavior and makes connectivity affect replication timing rather than UI persistence selection. The transition remains incremental because local-only/legacy records, existing local IDs, account ownership, remote reconciliation, and PWA lifecycle behavior still require proof.

### 3. Why not call `performUserSignInSync` whenever the browser fires `online`?

**Answer:** That function is an initial migration/conflict workflow, not a mutation journal. It can skip work after its migration marker is set, and its keep-local/keep-cloud choices are not a per-record conflict policy. Re-running it on every reconnect could re-import legacy data or overwrite local state without knowing which individual records changed. Reconnect should trigger a purpose-built reconciliation/replay mechanism, not blindly rerun initial migration.

### 4. Why not upload every IndexedDB row when connectivity returns?

**Answer:** A row snapshot cannot distinguish an unchanged row from a new or edited row, and absence cannot express a delete after a hard delete. Local auto-increment IDs are not equivalent to Firestore document IDs. Parent/child references need translation, and retries need stable remote identities. A bulk upload without these guarantees can create duplicates, resurrect deleted data, or attach history to the wrong vehicle.

### 5. Why is a durable outbox proposed instead of an in-memory retry queue?

**Answer:** The device can close, reload, suspend the PWA, or lose power between a local write and a retry. An in-memory queue disappears in those cases. A durable outbox written in the same Dexie transaction as the entity mutation preserves the intent across restarts. Stable operation IDs and remote document IDs make replay idempotent. This is a proposed design, not yet an implementation decision proven against every entity; the first implementation PR must validate the transaction model and migration compatibility.

### 6. Why preserve deletes as tombstones instead of inferring them from missing rows?

**Answer:** The local providers hard-delete records, so after deletion there is no row from which a sync process can infer intent. A tombstone/outbox delete operation records both the target identity and account scope. Vehicle deletion is especially important because it cascades to several local child tables and the Firestore vehicle provider separately deletes cloud child collections. The future design must define whether the cascade is one atomic logical operation or a resumable sequence.

### 7. Why not sync fuel records, parts, and every oil-change row in this change?

**Answer:** The current account migration does not include fuel records or parts, and the current product contract treats them as device-local. Legacy oil-change data has a separate migration path. Expanding sync coverage would change cross-device behavior and account expectations, not merely repair reconnect handling. These entities should remain out of scope until their data contract, IDs, migration, and UI expectations are explicitly specified.

### 8. Why call out receipt photos separately if their references are already in Firestore documents?

**Answer:** The local database stores the actual photo as a `Blob` in `receiptPhotos`; maintenance/document records store only reference metadata. Uploading the metadata does not upload the bytes. A cross-device sync claim would be misleading unless blob storage, upload retries, download, authorization, and cleanup are defined. The first implementation can explicitly defer attachments, but it must not present local-only photos as backed up.

### 9. Why not use last-write-wins to resolve concurrent edits?

**Answer:** A device may be offline while another device changes the same vehicle or maintenance record. Without a documented conflict rule, silently choosing one version can discard user work. Timestamps alone may not reliably establish intent across devices. Conflict policy needs a product decision and tests before implementation; the audit intentionally does not prescribe last-write-wins.

### 10. Why is the first PR documentation-only?

**Answer:** The audit found interacting risks in identity, deletes, parent-child relationships, account isolation, field mapping, and attachments. Implementing a broad sync engine before these contracts are agreed would bundle too many failure modes into one patch. This PR makes no runtime changes so it can be reviewed independently. It is not a substitute for implementation or runtime tests.

### 11. What evidence would falsify this audit?

**Answer:** The conclusion would need revision if a complete code-path trace or runtime test demonstrates that every IndexedDB mutation made by a signed-in offline user is durably replayed to the correct Firestore account after reconnect/reload, including updates and deletes, with stable IDs and no duplicates. Finding an uploader is not sufficient by itself; it must cover every supported write path and survive partial failures and account switching.

### 12. What has not been proven yet?

**Answer:** PR #96 now runs a Chromium browser-level offline/reconnect regression against Firebase Auth and Firestore Emulators and reproduces the current failure. It does not validate successful replay because no production outbox/replay exists yet. Mobile Safari/PWA lifecycle behavior, exhaustive dynamic caller tracing, all Firestore security-rule cases, and final conflict/attachment policies remain unproven.

### 13. What must the next implementation PR prove before it can be considered safe?

**Answer:** The initial source-level write-path inventory is recorded in PRs #94/#95 and the failing browser regression is merged in PR #96; the inventory is still provisional until repository-wide direct-write search and dynamic caller tracing are complete. The first behavior-changing implementation must prove account-scoped durable identity, atomic entity-plus-outbox writes, idempotent replay, delete handling, parent-child mapping, partial-failure recovery, remote-to-local reconciliation, and no cross-account replay. If any supported write path cannot be instrumented safely, narrow the entity scope and keep the affected path visibly local-only rather than claiming full sync.

## Architecture decision record: proposed safe foundation

This section turns the audit's broad recommendations into a reviewable target design. These are the defaults for the first implementation slice; they are not claims that the design has already passed runtime validation.

### Decision 1 — Make Dexie the local source of truth; use Firestore for replication

**Decision:** Move incrementally toward Dexie as the single local source of truth for UI reads and writes, online and offline. Firestore is the remote replication target. Connectivity must not select a different UI persistence provider.

**Reasoning:** The current provider switch creates two persistence paths and can hide a locally committed offline mutation as soon as the app returns to the Firestore-backed view. A Dexie-centric model keeps UI reads stable while replication proceeds independently. Firebase Auth and Firestore remain responsible for identity, authorization/security rules, and remote persistence.

**Rollout constraint:** Do not perform a one-shot provider rewrite. For each entity, first establish its identity and outbox contract, instrument every supported mutation path atomically, prove replay and remote-to-local reconciliation, and only then move that entity's UI reads to Dexie. Retire online/offline provider switching only after the entity's full path is covered. Preserve existing local primary keys.

**Delivery semantics:** Promise durable local intent and at-least-once delivery with idempotent remote effects and durable acknowledgement. Do not claim exactly-once delivery or introduce distributed transactions/CRDTs without a demonstrated product need.

**Acceptance proof:** An offline mutation survives reload, remains visible in the Dexie-backed UI through reconnect, is delivered without duplicate remote effects, and is durably acknowledged. A remote update is reconciled into Dexie without overwriting a pending local mutation.

### Decision 2 — Use a durable account-scoped identity map

**Decision:** Preserve existing Dexie primary keys and introduce a dedicated mapping record keyed by account + entity type + local ID, with a unique remote document ID for that same account/entity. New cloud-backed entities receive their remote ID before their first outbox entry is committed. Cloud downloads persist the mapping instead of keeping it only in an in-memory Map.

**Reasoning:** Local primary keys are heterogeneous (auto-increment numbers and string IDs). Replacing existing primary keys would create a broad migration and relationship risk. A mapping table lets the first sync implementation preserve current local references while giving every supported record a durable cloud identity. The account dimension prevents accidental cross-account identity reuse.

**Constraints:** Mapping creation and the corresponding local mutation/outbox entry must share one Dexie transaction. A mapping must never be inferred from a display name, timestamp, or mutable business field. Legacy records need an explicit, repeatable mapping/backfill step before replay.

**Acceptance proof:** Download → edit offline → reconnect updates the original cloud document; repeated retries do not create duplicates; account A's mapping cannot be used by account B.

### Decision 3 — Use an ordered durable outbox for the first implementation

**Decision:** Record each supported create/update/delete as a durable operation with a stable operation ID, account ID, entity type, local ID, remote ID, operation type, required parent references, a bounded metadata payload snapshot, base-version/dependency metadata, and creation time. Treat the operation intent and payload as immutable; delivery metadata (state, attempts, lease, last error) may change as replay progresses. Write the operation in the same Dexie transaction as the entity change. Never put receipt-photo blobs or other large binary content in the outbox.

**Reasoning:** An ordered journal is easier to reason about and audit than an initially clever coalescing queue. It preserves intent across reloads and makes operation order explicit. Coalescing can be considered later only with equivalence tests for create→update, update→update, create→delete, and update→delete sequences. Acknowledged entries may be compacted only after the acknowledgement is durably recorded; pending, blocked, and unacknowledged entries must never be pruned. Define a bounded retention/diagnostic policy before implementation so the queue cannot grow forever.

**Replay rules:**
- Process one account at a time and never replay unless the authenticated UID matches the operation's account ID.
- Coordinate tabs with a durable, expiring lease/claim stored transactionally in IndexedDB; an in-memory mutex alone is insufficient for a multi-tab PWA.
- Preserve per-entity ordering; enforce parent-before-child for creates and child-before-parent for deletes. A later operation on the same entity must depend on the prior operation's acknowledged revision, not repeatedly compare against the original pre-offline revision.
- Use the stable remote document ID and idempotent set/update/delete semantics; do not use an auto-generated remote ID on retry.
- Treat an operation as acknowledged only after the remote write succeeds and its local outbox state is durably updated.
- A stale in-flight lease must be recoverable after process termination; transient errors retry with bounded backoff, while permission/validation/conflict errors remain blocked and recoverable.
- Never delete the source record or its pending operation merely because the user signs out or changes account.

**Acceptance proof:** Crash/reload at every transition, duplicate replay, transient failure, permanent failure, and account switching all preserve intent without duplicate writes or cross-account leakage.

### Decision 4 — Make deletes explicit and resumable

**Decision:** A delete is an outbox operation, not an inference from a missing local row. For a vehicle with dependent cloud records, enqueue the dependent deletes and parent delete as a resumable dependency sequence. Do not assume a multi-document Firestore cascade is atomic.

**Reasoning:** The local delete may succeed while the network is unavailable, and remote child cleanup may fail partway through. A durable dependency sequence can resume without losing the original intent.

**Acceptance proof:** Interrupt a cascade after any child operation; replay completes the remaining operations and does not orphan or cross-delete another account's data.

### Decision 5 — Use optimistic concurrency; never silently overwrite

**Decision:** The first sync implementation must detect whether the remote record changed since the local edit's base version. Prefer a monotonically increasing document revision, incremented atomically in a Firestore transaction with security rules enforcing the permitted revision transition. A revision mismatch becomes an explicit conflict state; do not silently apply last-write-wins.

**Reasoning:** Client timestamps can be skewed and do not prove causal order. A revision checked atomically with the remote write gives a clearer conflict boundary.

**Open proof before implementation:** Existing cloud documents do not yet have a proven revision/backfill contract. Prototype how revisions are introduced for legacy documents, how creates and deletes participate, and how a chain of multiple pending edits advances its expected revision after each acknowledgement. A conflict must block dependent operations without discarding either version. If this cannot be implemented atomically with the current Firestore model, stop and revisit the conflict contract rather than falling back to timestamp-only LWW.

### Decision 6 — Defer blob synchronization explicitly

**Decision:** Receipt-photo blobs are outside the first metadata/outbox foundation. Do not claim that a photo is backed up or available cross-device until a storage contract exists for upload, authorization, retry, download, reference reconciliation, and cleanup.

**Reasoning:** A Firestore document containing photo metadata is not the photo bytes. Mixing Storage lifecycle into the initial outbox foundation would widen the failure surface substantially.

**Acceptance proof for a later attachment phase:** An interrupted upload resumes safely; metadata is not marked fully synced before the blob is available; delete and orphan cleanup are account-scoped. Until then, the UI must preserve local blobs and communicate their local-only status where relevant.

### Decision 7 — Keep the sync scope explicit

**Decision:** The initial implementation scope is limited to the currently account-migrated entities: vehicles, maintenance records, custom reminder types, inspection checklist state/logs, and vehicle documents. Fuel records, parts, and legacy oil-change rows remain outside the cloud-sync contract.

**Reasoning:** Expanding the set of cloud-backed entities changes product behavior and migration expectations. It should not happen accidentally as a side effect of fixing reconnect behavior.

### Dexie schema foundation (PR #98)

**Scope:** schema-only foundation; this does not enable outbox writes, replay, provider changes, or UI changes.

Dexie database version 12 adds two stores:

- `syncIdentityMap`: one durable mapping per account + entity type + stringified local ID, and one remote document mapping per account + entity type + remote ID. Both compound identities are unique. Local IDs are serialized as strings so numeric Dexie keys and existing string keys share one representation.
- `syncOutbox`: monotonically increasing local sequence, globally unique stable operation ID, account/entity/local/remote identity, operation type, immutable payload snapshot, optional base revision and dependency operation IDs, creation time, and mutable delivery metadata (status, attempt count, retry time, last error, acknowledgement time, blocked reason).

The outbox indexes support account/status/creation-time scans and per-account/per-entity sequence ordering. Supported entity types are explicitly limited to the account-migrated scope: vehicle, maintenance record, custom reminder type, inspection checklist state, inspection log, and vehicle document. Payloads are metadata only; blobs are excluded.

The v12 upgrade only creates these stores and indexes. It does not rewrite, backfill, delete, or reassign any existing entity rows. It does not add identity rows or outbox operations automatically. Real-browser IndexedDB migration coverage verifies the v10 → v12 and v11 → v12 paths preserve existing data and ownership, leave both new stores empty immediately after upgrade, and enforce unique account-scoped identity constraints and stable operation-ID uniqueness. A separate close/reopen test verifies identity and outbox records survive a Dexie connection restart.

This schema is a storage contract, not a completed sync engine. Cross-tab account leases, bounded retention/compaction policy, replay state transitions, remote revision semantics, and reconciliation remain separate implementation/proof requirements. Do not infer exactly-once delivery from the schema.

### Implementation order and stop conditions

1. Add schema-only identity-map/outbox tables and real IndexedDB migration/transaction tests; no production replay yet.
2. Complete the repository-wide direct-Dexie-write search and dynamic caller trace for the selected entity (start with Vehicle).
3. Instrument every supported Vehicle mutation in one Dexie transaction that includes entity state, identity mapping, and outbox intent.
4. Prove Vehicle create/update/delete replay, restart recovery, account isolation, idempotency, partial failure, and remote-to-local reconciliation with unit + Firebase Emulator tests.
5. Move Vehicle UI reads to Dexie only after its mutation, replay, and reconciliation paths are proven; remove its online/offline provider switching only when coverage is complete.
6. Add dependent entities one at a time, preserving parent identity and ordering. Add conflict states before enabling automatic replay for conflicting edits.
7. Keep attachments explicitly deferred until their storage contract is implemented.

Stop the rollout if any write path bypasses the outbox, any operation can replay under the wrong UID, any retry can create a second remote record, or a permanent failure can cause local data to be discarded. Do not enable a broader entity set to compensate for a missing proof.

### Decision confidence

| Area | Current decision | Confidence | Remaining proof |
|---|---|---|---|
| UI persistence architecture | Dexie-centric local source of truth; Firestore remote replication | Medium-high | Incremental entity migration, remote reconciliation, mobile PWA lifecycle test |
| Identity | Account-scoped mapping table | Medium | Schema/migration prototype and round-trip tests |
| Mutation journal | Ordered durable outbox | Medium | Atomic transaction, cross-tab lease, bounded retention, revision-chain replay |
| Deletes | Resumable dependency sequence | Medium | Firestore cascade/partial-failure emulator tests |
| Conflicts | Revision-based optimistic concurrency | Medium-low | Legacy revision backfill and conflict UX |
| Attachments | Defer blob sync explicitly | High | Later Storage contract |
| Entity scope | Keep current migration scope | High | Verify every writer in implementation inventory |

The mapping-table and ordered-outbox choices are the recommended starting point, not immutable doctrine. If the schema prototype reveals a simpler design with the same identity, atomicity, and recovery guarantees, revise this ADR before enabling replay.


## PR #100 — Vehicle source-level write-path trace

The follow-up trace records the current UI callers, provider split, system migration/materialization paths, and Vehicle-specific gaps in `docs/architecture/offline-sync-write-path-inventory.md`. It confirms the ADR's proposed sequence; it does not change the Dexie-centric decision or authorize runtime changes.

Important findings before the first Vehicle mutation implementation:

- `IndexedDBVehicleProvider.updateVehicle` currently separates ownership read/check from the update; these must become one Dexie transaction with identity and outbox writes.
- `SyncService.performInitialMigration` creates deterministic legacy Vehicle document IDs but does not persist the corresponding identity-map rows.
- `SyncService.downloadCloudDataToLocal` creates new local Vehicle IDs and retains cloud IDs only in a temporary Map. It must persist the mapping before offline edits can safely target downloaded documents.
- The current initial migration and cloud download payloads do not cover all fields in the `Vehicle` type, including current-odometer and purchase/finance metadata. A complete field mapping is a prerequisite for claiming safe round-trip reconciliation.
- The existing Firestore Vehicle delete cascade includes legacy cloud `oilChanges`, even though legacy oil-change rows are outside normal account sync. Preserve or explicitly revise this compatibility behavior.
- The local delete cascade also removes device-local Fuel/Parts rows and performs shared receipt-photo reference cleanup; preserve this local behavior without turning excluded entities/blobs into outbox entities.

The source-level UI caller trace is documented, but a complete local-checkout/static search and runtime instrumentation are still required before calling the inventory exhaustive. No production mutation, replay, provider switching, or UI behavior changed in this audit.

## PR — Atomic Vehicle create/update foundation

The first account-scoped Vehicle mutation path now writes local state, durable identity, and immutable outbox intent in one Dexie read-write transaction.

- A new signed-in offline Vehicle receives a stable remote document ID before the transaction commits. The transaction inserts the Vehicle row, account-scoped identity mapping, and a full create snapshot in the outbox.
- An update requires an existing account-scoped Vehicle identity. The transaction reads and verifies ownership, creates a full updated snapshot using the mapped remote Vehicle ID, inserts the outbox intent, and updates the Vehicle row. Missing identity fails closed rather than guessing a remote document or creating a duplicate.
- Reminder interval keys are translated through persisted custom reminder-type identity mappings; built-in IDs remain unchanged.
- Initial legacy migration and cloud download now persist Vehicle and custom reminder-type identity mappings. Cache replacement refuses to clear account data while non-acknowledged outbox operations exist, and identity rows are replaced in the same cache transaction.
- Initial migration also refuses to run while non-acknowledged outbox operations exist, preventing the bootstrap path from duplicating pending local creates or updates.
- Device-local (`userId = local`) writes remain local-only and do not create cloud identity or outbox entries.

`tests/vehicle-mutation-atomicity.spec.ts` now verifies rollback after an outbox insert has occurred, then closes/reopens IndexedDB and inspects persisted state. This phase still does not implement replay, remote revision checks, conflict handling, or reconciliation. Do not enable replay or switch Vehicle UI reads to Dexie until those later proofs pass.

## Vehicle delete intent foundation

Signed-in IndexedDB Vehicle deletion now requires a persisted account-scoped Vehicle identity and writes one logical Vehicle-delete outbox operation in the same Dexie transaction as the existing local cascade. The operation stores the mapped remote document ID, uses a null payload, and depends on earlier non-acknowledged outbox operations for that Vehicle. The identity mapping is retained while the delete is pending so replay can resolve the durable target.

The local cascade contract remains unchanged, including local cleanup of legacy oil changes, Fuel/Parts, reminder types, inspection data, vehicle documents, and unreferenced receipt-photo blobs. A real IndexedDB browser test verifies that a failure after the outbox insert rolls back both the intent and the entire local cascade. The earlier cascade-cleanup failure test remains in place.

This adds durable delete intent but not remote delete replay. Any future replay must use the accepted client tombstone contract: owner-authorized reservation, Rules-enforced child-write fence, bounded child batches, legacy `oilChanges` cleanup, and a retained parent. It must never physically delete the remote Vehicle. Vehicle UI reads still switch providers with connectivity; do not treat a queued delete as remotely applied or enable replay until worker, reconciliation, and account-isolation proofs pass.


## Legacy Vehicle identity recovery boundary

Automatic identity backfill for historical Vehicle rows is intentionally not enabled.

The old migration marker is account-wide, not per-record provenance. Historical local rows may come from either:
- the original deterministic migration, where the local numeric ID was used to construct `legacy_<uid>_vehicle_<localId>`; or
- an older cloud download, where Firestore document IDs were not retained while Dexie assigned new auto-increment IDs.

Those origins cannot be distinguished reliably after the fact. A matching deterministic document ID, owner, and `createdAt` timestamp still do not prove that a given local row originated from that document: local IDs can be reused, timestamps are business data rather than identity, and historical records may have been edited before any future immutability rule existed.

Therefore:
- Do not infer or backfill an identity for an unmapped historical Vehicle.
- Keep account-scoped Vehicle updates fail-closed when no persisted identity mapping exists.
- Preserve existing local data; do not replace it with a cloud download merely to reconstruct IDs.
- New migrations and cloud downloads must persist identity mappings in the same operation that materializes local rows. This is the forward-looking provenance boundary.
- A future recovery path must rely on durable per-record provenance written at the time the local row is created/downloaded, or on an explicit user-mediated reconciliation with a separately proven matching contract. An account-wide migration marker or mutable field comparison is insufficient.

This limitation is deliberate data-integrity protection, not a transient network error. It does not enable outbox replay or change Vehicle delete behavior.

## Vehicle revision and conflict contract prototype

Vehicle creates start at revision 1. Supported online updates and initial migrations read the current document in a Firestore transaction and write the next revision. A missing revision on a legacy document is interpreted as revision 0, so its first supported update writes revision 1. Outbox Vehicle update/delete intents capture their base revision and dependencies, but no replay worker currently consumes them.

`tests/vehicle-revision-contract.spec.ts` runs against the Auth and Firestore Emulators in pull-request CI. It verifies that Rules reject a create without revision 1 and an update without an increment, sequential updates advance revisions, stale expected revisions produce an explicit `VehicleRevisionConflictError`, concurrent writes from the same base allow only one winner, and a legacy revisionless document upgrades from revision 0 to 1.

The rules intentionally make revision checks mandatory for all Vehicle writes, including writes by existing clients. Older deployed clients that create revisionless Vehicles or update without incrementing `revision` will be rejected after these rules are deployed. Do not deploy the strict rules until the client rollout and minimum-supported-version strategy are explicitly decided and validated. Existing revisionless cloud documents remain readable and can be advanced by the new transactional client.

This prototype proves update revision semantics only. The client tombstone implementation now fences concurrent Vehicle/child mutations and resumes a bounded child cascade after restart, but it does not implement outbox replay or make provider switching safe. Revision enforcement and the tombstone cascade do not enable outbox replay.


## Vehicle delete-fence contract (client tombstone implementation)

The current contract is documented in `docs/architecture/vehicle-delete-fence-contract.md` and implemented by the Firestore provider and Rules. No Firebase Functions or other trusted backend is used.

The remote lifecycle is `active` → `deleting` → retained tombstone. The owner commits the transition in a Firestore transaction using a stable operation ID, server timestamp, and monotonic revision. The parent remains permanently present; the client drains children in bounded batches and resumes after reload by reading the operation ID from the tombstone. Normal Vehicle reads hide tombstones.

Every vehicle-bound child create/update requires a stable string remote Vehicle ID, matching owner, and active parent. User-wide reminder types without a `vehicleId` are outside a particular Vehicle cascade. Legacy numeric child references remain eligible for cleanup. Rules deny client parent deletion and block child writes after reservation while allowing owner child deletes during cleanup.

Vehicle delete replay remains disabled; this change does not implement an outbox replay worker or change the local Dexie cascade.


## Maintenance record outbox foundation

The signed-in IndexedDB maintenance provider now journals create, update, and delete intent in the same Dexie transaction as the local mutation.

- Every new account-owned maintenance record receives a stable remote document ID and account-scoped identity-map row.
- Create/update payloads preserve the supported maintenance fields and receipt-photo references (metadata only; blob bytes remain excluded).
- Local Vehicle IDs and custom reminder-type IDs are translated through persisted identity mappings before writing the remote payload. Built-in reminder type IDs remain unchanged.
- Operations depend on pending parent Vehicle and custom reminder-type operations. Updates and deletes also depend on earlier operations for the same maintenance record.
- Mutations fail closed when the Vehicle, custom reminder type, or maintenance record has no valid account-owned identity, or when the parent/type is pending deletion.
- Vehicle deletion now waits for all pending maintenance-record operations targeting that remote Vehicle, in addition to its existing Vehicle and reminder-type dependencies. This prevents a delayed maintenance write from arriving after the remote tombstone cascade.
- Device-local records retain their previous local-only behavior. Legacy oil-change migration and cloud materialization are not converted into user-intent outbox events by this change.

The new real-IndexedDB browser test exercises create/update/delete journaling, remote identity mapping, dependency ordering, Vehicle-delete ordering, and rollback after an injected outbox failure. This is mutation-intent coverage only: no replay worker, remote reconciliation, or provider-switching change is included.


## Inspection checklist and log outbox foundation

The signed-in IndexedDB Inspection provider now journals checklist-state and inspection-log create/update/delete intent atomically with local Dexie mutations.

- Checklist state uses the account-scoped deterministic remote document ID `<uid>_<remoteVehicleId>`; local Vehicle IDs are resolved through the Vehicle identity map.
- Inspection logs preserve their stable log ID as the remote document ID for new offline-created logs. Deletes require a persisted identity mapping and fail closed when provenance is ambiguous.
- Checklist and log operations depend on pending parent Vehicle operations and earlier operations for the same Inspection entity. Payloads carry the remote Vehicle ID, never the local IndexedDB ID.
- Vehicle deletion now waits for pending Inspection checklist and log operations targeting that remote Vehicle, preventing delayed child writes after the tombstone cascade.
- Initial migration and cloud materialization now persist Inspection identity mappings. Existing local rows without a mapping are not assigned guessed log identities.
- Firestore Rules already permit owner-scoped Inspection log list queries through `allow read: if isOwnerExisting() || isAdmin()` (`read` includes `list`); the separate admin-only `allow list` does not override it because matching Rules grants are ORed. No Rules change is needed. The Emulator test locks in owner-scoped access and denial of unscoped/cross-account queries.
- Device-local behavior remains local-only. This is mutation-intent and identity coverage only; it does not enable replay, provider switching, reconciliation, or deployment.

The real-IndexedDB browser test covers checklist create/update/delete, log create/delete, identity mapping, parent and same-entity dependency ordering, Vehicle-delete ordering, and transaction rollback. A Firestore Emulator test covers owner-scoped Inspection log queries and rejects unscoped or foreign-account queries.


## Vehicle document outbox foundation

The signed-in IndexedDB Vehicle document provider now journals create, update, and delete intent atomically with the local document mutation.

- New documents receive a stable remote document ID and account-scoped identity mapping in the same Dexie transaction as the local row and create operation.
- Create/update payloads use the mapped remote Vehicle ID and preserve document metadata, including receipt-photo references only. Blob bytes remain excluded under the existing attachment deferral.
- Updates and deletes require an existing account-scoped document identity; unknown provenance fails closed rather than guessing a cloud document ID.
- A Vehicle document cannot be moved to a different Vehicle through update. Parent ownership and Vehicle identity are validated inside the same transaction as the mutation.
- Operations depend on pending parent Vehicle operations and earlier operations for the same document. Vehicle deletion now waits for pending Vehicle document operations targeting that remote Vehicle.
- Initial legacy migration and cloud materialization persist Vehicle document identity mappings. Cloud cache replacement retains its existing pending-outbox guard.
- Device-local writes remain local-only. No replay worker, reconciliation, provider switching, Firebase Functions, or deployment is included.

The real-IndexedDB browser test covers create/update/delete, remote identity mapping, local/remote Vehicle ID translation, dependency ordering, Vehicle-delete ordering, and rollback after an injected outbox failure. The Firebase Emulator migration harness additionally verifies deterministic migration identity and cloud-materialization identity. These tests establish durable mutation intent and identity only; they do not prove remote delivery or cross-device photo availability.
