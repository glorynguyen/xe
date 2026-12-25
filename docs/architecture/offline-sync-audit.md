# Offline-to-cloud synchronization audit

**Status:** Source-level audit completed; end-to-end reproduction and runtime validation remain outstanding.  
**Scope:** Signed-in users who create or change data while the app is offline.  
**Behavior change:** None. This document records verified architecture and defines safety requirements before implementation.

## Executive summary

The current signed-in offline path can write user data to IndexedDB without a corresponding upload when connectivity returns.

This is not simply a missing retry around a Firestore request. The application deliberately switches between two independent persistence paths:

- Signed-in + online: Firestore providers.
- Signed-in + offline: IndexedDB providers.

The Firestore SDK is already configured with persistent local caching, but the provider factories bypass Firestore while `navigator.onLine` is false. The IndexedDB providers write directly to Dexie tables. Returning online changes the subscriptions/providers; it does not replay those IndexedDB mutations.

The initial sign-in migration is not an incremental sync mechanism. Once `migration_completed_<uid>` is true and no unclaimed legacy data is found, `performUserSignInSync` returns early. The app invokes that flow from the `user`-dependent effect in `App.tsx`, not from the browser's `online` event.

**Impact:** an offline-created or offline-edited record can remain on the device while the online Firestore view no longer shows it. A reload while online can produce the same result. The local record is not necessarily deleted, but it may be hidden by the provider switch and is not guaranteed to reach the cloud.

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

**Answer:** The architectural gap is supported by source inspection: signed-in offline factories select IndexedDB providers; those providers write directly to Dexie; the inspected reconnect handlers rebuild providers but do not enqueue or replay those Dexie writes; and the sign-in migration can return early after its completion marker is set. However, this PR has not yet reproduced the complete scenario in a browser or emulator. Therefore the claim is a high-confidence source-level defect, not a verified production incident. The implementation PR must add a failing regression test before changing behavior.

### 2. Why not simply keep using Firestore while offline?

**Answer:** Firestore persistent local caching is already configured and its SDK can queue Firestore writes while disconnected. But the current application deliberately selects IndexedDB providers when `navigator.onLine` is false. Changing that selection is not automatically safe: local-only or legacy records, existing local IDs, and account ownership still need reconciliation. A future design may simplify the architecture around Firestore's queue, but it must first prove that all required operations, PWA lifecycle behavior, and local-first UX remain correct.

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

**Answer:** This PR has not run a browser-level offline/reconnect reproduction, Firebase Emulator integration test, or mobile Safari/PWA lifecycle test. It has not completed a line-by-line inventory of every UI write path, validated all Firestore security-rule cases, or finalized conflict and attachment policies. Those are explicit follow-up gates, not assumed successes.

### 13. What must the next implementation PR prove before it can be considered safe?

**Answer:** It must first produce a complete write-path inventory and a failing test for the offline/reconnect scenario. It must then prove account-scoped durable identity, atomic entity-plus-outbox writes, idempotent replay, delete handling, parent-child mapping, partial-failure recovery, and no cross-account replay. If any supported write path cannot be instrumented safely, the implementation must narrow its scope and keep the affected path visibly local-only rather than claiming full sync.
