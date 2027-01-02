# Receipt Photo Reference Reachability Audit

**Status:** Source-based follow-up to PR #209; documentation only.
**Baseline:** `main` at `5ba03462673643e61d018cb12442b48327477785` (PR #209 merge).
**Related:** `receipt-photo-cloud-writer-audit.md`, `receipt-photo-cloud-cleanup-contract.md`.

## 1. Correction to PR #209

PR #209 incorrectly stated that the inspected Vehicle Documents UI does not create receipt-photo references. The current `src/pages/VehicleDocuments.tsx` does have an active attachment flow:

- `handlePhotoChange` compresses the selected file and calls `savePhotoLocal`.
- The resulting reference is stored in page state and included in the create/update payload as `receiptPhotos` when the array is non-empty.
- This is a separate, bespoke single-file picker, not `ReceiptPhotoUploader`.

The corrected conclusion is: **Vehicle Documents can create and persist receipt-photo references, but the active path does not upload the associated blob to Cloud Storage or enqueue the local/cloud receipt-photo job lifecycle.** The prior PR's schema-capability-only wording is false.

## 2. Reachable Vehicle Document write path

### UI and local persistence

- `src/pages/VehicleDocuments.tsx` is the active UI. `src/hooks/useVehicleDocuments.ts` delegates create/update/delete to the repository.
- `src/services/providers/VehicleDocumentRepository.ts` always returns `IndexedDBVehicleDocumentProvider` (authenticated users and local mode).
- `src/services/providers/IndexedDBVehicleDocumentProvider.ts` writes the document row, identity map, and outbox operation in one Dexie transaction. The remote payload copies `record.receiptPhotos`, but the transaction does not include `receiptPhotoJobsTable` and does not enqueue upload/delete jobs.
- `src/services/vehicleDocumentOutboxAdapter.ts` accepts an array-valued `receiptPhotos` field and writes the Vehicle Document mutation. It does not create Firestore `receiptPhotoJobs` intents.
- `src/hooks/useInspectionSyncRuntime.ts` starts `subscribeVehicleDocumentSnapshots` after Vehicle sync readiness. `vehicleDocumentSnapshotSync.ts` and `vehicleDocumentSnapshotReconciliation.ts` mirror server-confirmed references into Dexie; this is a read/materialization path, not a photo writer.

### Blob lifecycle defects in the UI

- `handleRemove` calls `deletePhotoLocal` immediately, before the edited Vehicle Document is saved. Cancelling the edit or failing the save can therefore leave the persisted record referencing a blob already removed from this device.
- `handleDelete` deletes local blobs before calling `deleteDocument`. If the record mutation fails, the still-persisted record can reference a missing local blob.
- The edit payload includes `receiptPhotos` only when `photos.length > 0`. Removing the final photo omits the field rather than sending an explicit empty array. The IndexedDB provider merges omitted fields from the existing row, so the old reference is retained even though its local blob has already been deleted. Existing UI test coverage verifies that the Remove scan button disappears, but does not submit the edit and assert persisted/outbox state.
- The Vehicle Documents UI creates a reference with the same `savePhotoLocal` primitive used by Maintenance Records. It does not call `ReceiptPhotoUploader`, `resolvePhotoUrl`, `uploadPhotoCloud`, or enqueue a receipt-photo job from this page. No supported cloud upload path is established for these new Vehicle Document attachments.

These are observed source-level hazards; this audit did not run a new reproduction against a deployed account or inspect production objects.

## 3. Other reachable writers and migration paths

### Maintenance Record

- `AddMaintenanceRecord.tsx` and `EditMaintenanceRecord.tsx` render `ReceiptPhotoUploader`; `ViewMaintenanceRecord.tsx` renders it read-only.
- `ReceiptPhotoUploader` calls `savePhotoLocal`; removal only updates the form selection and intentionally preserves the blob until the owning record mutation is persisted.
- `IndexedDBMaintenanceRecordProvider` includes `receiptPhotoJobsTable` in its create/update/delete transactions and enqueues local jobs.
- `maintenanceRecordOutboxAdapter.ts` creates Firestore photo intents transactionally with the remote Maintenance Record mutation.
- `useMaintenanceRecords.ts` uses the IndexedDB provider for CRUD and creates `FirestoreMaintenanceRecordProvider` as a one-way snapshot mirror. The direct CRUD methods in the Firestore provider exist, but were not found as the active UI CRUD route in this path review.

### Initial legacy migration — important additional bypass

`src/services/syncService.ts` is reachable from `App.tsx` through `performUserSignInSync` and from `DataSyncModal.tsx` through `handleDataConflict`.

- `performInitialMigration` writes legacy Maintenance Records with `receiptPhotos` in Firestore batches, but the inspected migration block does not create matching Firestore receipt-photo intents or local receipt-photo jobs.
- The same migration directly creates Vehicle Document Firestore records with `receiptPhotos`, also without photo intents/jobs.
- Consequently, pre-existing local photo references carried through the keep-local/sign-in migration can become cloud record references without a corresponding upload intent. The cloud object may not exist even though the record contains a reference.
- `downloadCloudDataToLocal` copies cloud `receiptPhotos` references into local Maintenance Record and Vehicle Document rows. This is a restore/materialization path; it does not create new cloud references or local blobs. The ordinary Vehicle Document snapshot reconciler likewise copies references only.

Migration and restore must be treated separately from ordinary local-first CRUD. A future registry backfill must account for both.

## 4. Legacy direct provider surfaces

- `FirestoreVehicleDocumentProvider` still contains direct Firestore `setDoc`/`updateDoc`/`deleteDoc` methods and carries `receiptPhotos` on reads. The active repository factory reviewed here does not select it; no active UI CRUD call to this provider was identified in this bounded path trace. Keep it classified as a legacy/alternate surface until repository-wide import reachability is mechanically verified.
- `FirestoreMaintenanceRecordProvider` has direct CRUD methods that manage photo intents, but the current hook constructs it as a snapshot mirror and sends CRUD to the IndexedDB provider.
- This review did not treat GitHub code-search's empty responses as proof that no other direct instantiation or call site exists.

## 5. Updated writer matrix

| Path | Record/reference write | Local photo job | Firestore photo intent | Cloud Storage upload/delete |
|---|---|---|---|---|
| Maintenance Record UI CRUD | Dexie + outbox | Yes, same Dexie transaction | Yes, same Firestore record transaction | Worker after cloud intent claim |
| Vehicle Document UI create/update/delete | Dexie + outbox | No | No | No supported upload/delete path |
| Vehicle Document UI remove scan | Form state + immediate local blob deletion | No | No | No |
| Vehicle Document snapshot listener | Dexie materialization | No | No | No |
| Legacy sign-in / keep-local migration (Maintenance Record) | Direct Firestore batch | No matching job established | No matching intent established | No matching worker path established |
| Legacy sign-in / keep-local migration (Vehicle Document) | Direct Firestore transaction | No | No | No |
| Keep-cloud / full-cache download | Dexie materialization of cloud refs | No new job | No new intent | No |
| Legacy direct Firestore Vehicle Document provider | Direct CRUD methods exist | No | No | No; active reachability unproven |

## 6. Decisions required before registry runtime

1. Decide whether Vehicle Documents are supported receipt-photo owners. If yes, add local job enqueue to the same Dexie transaction as each document mutation, create immutable Firestore intents in the same Firestore transaction as the record mutation, and extend the Rules receipt contract to authorize this owner type. If no, reject or remove the field and attachment UI rather than silently accepting references.
2. Fix the Vehicle Documents UI lifecycle: defer local blob deletion until the owning mutation commits; send an explicit empty `receiptPhotos: []` when the last reference is removed; cover save failure/cancel and shared-reference cases.
3. Define migration behavior for existing Maintenance Record and Vehicle Document photo references. Migration must either publish matching upload intents for locally available blobs or explicitly classify references as legacy/unavailable; do not assume that copying the Firestore field uploads the bytes.
4. Preserve the Vehicle cascade gap from PR #209: child Maintenance Record deletion during parent drain still lacks a child photo delete intent. The trusted cascade protocol must remove references without fabricating a child mutation receipt.
5. Only after all supported writers and migration routes are enumerated should the asset registry's reference count/reservation protocol be implemented.

## 7. Scope and confidence

This pass traced the concrete active page → hook → repository/provider → outbox adapter path, the snapshot subscription/materialization path, the sign-in migration and conflict-choice entry points, and the receipt-photo worker/service boundary. It inspected relevant UI/provider tests for current assertions.

This is a targeted reachability audit, not proof that every repository import, admin script, historical migration, or production record has been enumerated. The GitHub code-search endpoint returned no usable source matches in this environment; empty search results are not used as negative evidence. No production Storage listing or live-account reproduction was performed.

No runtime code, Firestore Rules, Storage Rules, index, deployment, or production data was changed.
