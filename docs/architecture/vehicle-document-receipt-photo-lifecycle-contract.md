# Vehicle Document Receipt Photo Lifecycle Contract

**Status:** Proposed implementation gate — documentation only; no runtime, Firestore Rules, Storage Rules, deployment, or production-data changes.
**Baseline:** `main` at `99b94b26ec691b8f793f070b117f3ca9cb07183c` (PR #210 merge, 2027-01-02).
**Related:** `receipt-photo-reference-reachability-audit.md`, `receipt-photo-cloud-writer-audit.md`, `receipt-photo-cloud-cleanup-contract.md`.

## 1. Decision

Vehicle Documents remain supported owners of receipt-photo references. Their authenticated CRUD path will use the existing local-first Dexie/outbox protocol and the existing receipt-photo worker. Do not create a second photo queue, upload worker, Storage path, or lease protocol.

The implementation is deliberately asymmetric until a cloud asset/reference registry exists:

- **Create / attach:** enqueue an account-scoped local upload job in the same Dexie transaction as the Vehicle Document row, identity, and outbox operation. The Firestore outbox adapter creates the matching immutable upload intent in the same Firestore transaction as the Vehicle Document mutation receipt.
- **Remove / detach / delete:** update the Vehicle Document reference list with the record mutation, but do not create a Storage delete intent or delete the local blob yet. Keep the bytes conservatively. A query of current records or a local reference count is not authoritative enough to prove that a photo is unreferenced across devices and migration paths.
- **Future delete support:** enable only after the asset/reference reservation protocol in `receipt-photo-cloud-cleanup-contract.md` can atomically prevent new references, account for both Maintenance Record and Vehicle Document owners, and safely coordinate upload generations.

This prevents a Vehicle Document removal from deleting a blob still referenced by a Maintenance Record or another Vehicle Document. It accepts temporary orphan retention as the safe failure mode.

## 2. Owner-aware Firestore intent schema

Extend the existing `receiptPhotoJobs` intent with an explicit owner discriminator, preserving Maintenance Record compatibility:

- Maintenance Record intent: `ownerType: 'maintenanceRecord'`, `maintenanceRecordId`, `operationId`, `recordRevision`.
- Vehicle Document intent: `ownerType: 'vehicleDocument'`, `vehicleDocumentId`, `operationId`, `recordRevision`.
- Both retain `jobId`, `userId`, `photoId`, `action: 'upload'`, `status: 'pending'`, `attemptCount: 0`, and `createdAt`.

Rules must require exactly the key set for the selected owner type, validate the matching post-write record through `getAfter`, and require owner, revision, and last-mutation operation ID to match. Do not accept a client-supplied collection path or arbitrary owner ID. Existing Maintenance Record intent documents remain readable and their lease/complete/failure state machine remains unchanged.

The deterministic job ID remains `{operationId}_{photoId}_{action}`. Replays must produce the same intent identity and payload. A conflicting pre-existing intent must fail closed rather than be overwritten with different ownership metadata.

## 3. Local atomicity

For authenticated Vehicle Document mutations:

1. Include `receiptPhotoJobsTable` in the same Dexie transaction as `vehicleDocumentsTable`, `syncIdentityMapTable`, and `syncOutboxTable`.
2. On create, enqueue one upload job for each distinct photo ID in the persisted `receiptPhotos` array.
3. On update, enqueue upload jobs only for IDs newly introduced relative to the previous persisted record. Do not enqueue delete jobs for removed IDs in this phase.
4. On delete, do not enqueue photo delete jobs. The owning record tombstone is still delivered normally.
5. Use the outbox operation ID to derive stable local job IDs through `createReceiptPhotoJobId`; do not invent a separate ID format.
6. Keep `userId === 'local'` behavior local-only and do not create authenticated jobs for local mode.

A failed Dexie transaction must roll back the record, outbox operation, identity, and every photo job together.

## 4. Remote atomicity and revision semantics

The Vehicle Document outbox adapter must mirror the Maintenance Record adapter's upload-intent behavior without copying Maintenance Record-specific parent rules:

- Create: write the Vehicle Document create receipt and upload intents for all distinct attached photo IDs in one Firestore transaction at revision 1.
- Update: compute the photo-ID set difference from the current remote record and the next payload. Write upload intents only for newly attached IDs in the same transaction as the revisioned Vehicle Document update.
- Delete: retain the existing soft tombstone behavior; do not emit photo delete intents.
- Exact retry: if the operation receipt already exists, return the original acknowledgement and do not recreate or mutate intents.
- Parent Vehicle ownership/lifecycle checks and immutable Vehicle parent semantics remain unchanged.

Do not claim that a local upload job proves a cloud intent exists. The existing worker must continue to claim the Firestore intent before uploading bytes.

## 5. UI lifecycle

The Vehicle Documents form must treat the photo list as draft state until the record mutation succeeds:

- Removing a photo from the form only updates React state. It must not call `deletePhotoLocal`.
- Cancelling or resetting an edit preserves every blob referenced by the persisted record.
- Submitting an edit always sends `receiptPhotos: photos`, including an explicit empty array when the final photo is removed.
- Deleting a Vehicle Document first commits `deleteDocument`; it must not delete blobs before that promise succeeds.
- No post-commit local blob deletion is introduced in this phase because other local records may share the same photo ID and remote references are not authoritatively enumerated.
- Failed save/delete leaves the persisted record and its local photo bytes intact.

The UI should continue to use `savePhotoLocal` for newly selected files; attachment alone does not enqueue work. Jobs are created only at the owning record's successful Dexie mutation boundary.

## 6. Legacy data and migration

Do not synthesize upload jobs for existing cloud references during ordinary snapshot materialization or keep-cloud restore: those paths may not possess the original Blob. Do not treat a missing local Blob as permission to upload an empty object or delete the cloud reference.

Existing Vehicle Document references fall into three cases:

1. Local row with a matching local Blob: the next successful edit that newly attaches a photo may upload it; existing references are not automatically re-uploaded in this phase.
2. Cloud reference with no local Blob: preserve the reference and classify it as legacy/unavailable until an explicit migration/backfill policy exists.
3. Local legacy row with a Blob but no upload job: do not silently attribute or upload it on sign-in. A future explicit migration must verify account ownership and parent identity first.

The separate `syncService.ts` initial migration path remains a known writer bypass for both Maintenance Records and Vehicle Documents. This PR does not claim to repair it.

## 7. Required tests before runtime merge

### Dexie / provider
- Authenticated create with zero, one, and duplicate photo IDs.
- Authenticated update adding a photo creates exactly one upload job; unchanged IDs create none.
- Update removing the last photo persists `receiptPhotos: []` and creates no delete job.
- Delete creates the normal outbox tombstone and no photo delete job.
- A forced transaction failure rolls back the record, identity, outbox, and photo jobs.
- Local-only mode creates no account-scoped jobs.

### Firestore Emulator / Rules
- Vehicle Document create with photos creates matching owner-aware upload intents atomically.
- Update attaching a new photo creates one intent at the resulting revision.
- Exact replay is idempotent and does not mutate a completed/in-flight intent.
- Wrong account, wrong owner type, mismatched document ID, stale revision, or wrong operation receipt is rejected.
- Existing Maintenance Record intent creation, claim/reclaim, complete, failure, and lease fencing remain green.

### UI
- Remove then cancel leaves the persisted photo and Blob intact.
- Remove last photo then save sends an explicit empty array and clears the persisted reference.
- Failed save leaves existing Blob intact.
- Failed delete leaves record and Blob intact.
- Successful delete does not eagerly delete a blob that may be shared.

## 8. Non-goals and follow-up gates

- No asset registry, reference-count mutation, Storage deletion, Cloud Function, or cleanup worker.
- No change to Vehicle cascade semantics or its known Maintenance Record photo cleanup gap.
- No migration/backfill of existing cloud references or historical Storage objects.
- No direct Firestore CRUD provider activation.
- No production data or infrastructure changes.

After this contract is reviewed, the runtime implementation should be split into independently verifiable changes: (1) local Dexie jobs + UI correctness, (2) Firestore owner-aware upload intents + Rules and Emulator tests, and (3) legacy writer/migration audit. Destructive photo deletion remains blocked until the asset registry/reference reservation contract is implemented and verified.
