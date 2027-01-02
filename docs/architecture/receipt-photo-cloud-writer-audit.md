# Receipt Photo Cloud Writer Audit

**Status:** Source audit — documentation only; no runtime, Firestore Rules, Storage Rules, index, deployment, or production-data changes.
**Baseline:** `main` at `3bf3579f7153141896a848c6ed34c22e6115c912` (PR #208 merge, 2027-01-02).
**Related:** `receipt-photo-cloud-cleanup-contract.md`, `entity-sync-inventory.md`.

## 1. Executive summary

The active Maintenance Record path has a coherent local-first receipt-photo job flow: Dexie mutation and local job creation are atomic; the outbox adapter creates immutable Firestore intents in the same transaction as the remote Maintenance Record mutation; the worker claims the Firestore intent before touching Storage.

The audit found two important gaps:

1. **Vehicle Document receipt-photo references are accepted and persisted, but are not wired into the receipt-photo job/intent lifecycle.** The local provider includes `receiptPhotos` in the remote payload, and the outbox adapter validates that the field is an array, but the adapter does not create upload/delete intents. The active UI uses a bespoke photo picker rather than the shared `ReceiptPhotoUploader`; the follow-up audit establishes that it creates local blobs and persists references but does not upload them or enqueue jobs/intents.
2. **Vehicle cascade bypasses per-Maintenance-Record photo delete intent creation when the child is physically removed as part of the parent deletion.** The Maintenance Record outbox adapter explicitly acknowledges a missing child when its parent Vehicle is already `deleting`; that branch does not create a receipt-photo delete intent. The parent cascade is therefore a known source of remote Storage orphans.

No evidence in this audit supports enabling Storage deletion based on a Firestore query alone. The asset/reference reservation contract in the companion design remains necessary.

## 2. Active write paths

### 2.1 Maintenance Record — local-first UI path

- `src/services/providers/MaintenanceRecordRepository.ts` selects `IndexedDBMaintenanceRecordProvider` for authenticated users; the comment states authenticated CRUD is local-first and Firestore is a one-way snapshot source.
- `src/hooks/useMaintenanceRecords.ts` uses that repository for add/update/delete. It separately creates a `FirestoreMaintenanceRecordProvider` only to mirror snapshots into Dexie.
- `src/components/ReceiptPhotoUploader.tsx` calls `savePhotoLocal`; it does not upload directly to Storage. The add/edit Maintenance Record pages pass the selected photo references into the Maintenance Record payload.
- `src/services/photoService.ts` owns the local blob store and the Storage SDK primitives. The inspected upload/delete functions use the fixed path `users/{uid}/receiptPhotos/{photoId}`, validate owner/photo ID, validate upload MIME/size, and treat Storage object-not-found as idempotent delete success.
- `src/services/providers/IndexedDBMaintenanceRecordProvider.ts` includes `receiptPhotoJobsTable` in create/update/delete Dexie transactions:
  - create enqueues one upload job per distinct photo ID;
  - update enqueues uploads for newly attached IDs and deletes for removed IDs;
  - delete enqueues delete jobs for all current photo IDs.
  These jobs are committed atomically with the local record/outbox mutation.
- `src/services/maintenanceRecordOutboxAdapter.ts` writes Firestore `receiptPhotoJobs` intents in the same Firestore transaction as the remote Maintenance Record create/update/tombstone. It derives the delta from the existing and next remote `receiptPhotos` arrays and records owner, Maintenance Record ID, photo ID, action, operation ID, and record revision.
- `src/services/providers/FirestoreMaintenanceRecordProvider.ts` also contains direct Firestore CRUD methods that create corresponding intents transactionally. However, the inspected active repository factory does not select this provider for CRUD; the hook uses it as a snapshot mirror. Treat its mutation methods as a legacy/alternate surface until call-site reachability is exhaustively proven.

### 2.2 Receipt-photo execution and recovery

- `src/services/receiptPhotoWorker.ts` is the only inspected caller of `uploadPhotoCloud` and `deletePhotoCloud`. It first claims the cloud intent, then performs the Storage side effect, then acknowledges the cloud lease before completing the local job.
- `src/services/firestoreReceiptPhotoIntentLifecycle.ts` implements owner-scoped, token-fenced claim/reclaim/complete/fail transitions for Firestore intents.
- `src/services/receiptPhotoIntentReconciliation.ts` and `src/services/receiptPhotoRecovery.ts` reconcile/import durable cloud intents and recover local work. They do not create new business-record references or provide an authoritative cloud reference registry.
- `src/services/receiptPhotoJobs.ts` owns local job enqueue/lease/retry state. Its generic enqueue helper can create a local job independently, but that does not establish a valid Firestore intent or prove that a Storage delete is safe.

## 3. Vehicle Document path

- `src/services/providers/VehicleDocumentRepository.ts` selects `IndexedDBVehicleDocumentProvider` for authenticated users.
- `src/hooks/useVehicleDocuments.ts` delegates CRUD to that provider.
- `src/services/providers/IndexedDBVehicleDocumentProvider.ts` persists `receiptPhotos` in the local row and copies them into the outbox payload. Its inspected create/update/delete Dexie transactions include the document, identity map, and outbox tables, but not `receiptPhotoJobsTable`.
- `src/services/vehicleDocumentOutboxAdapter.ts` validates that `payload.receiptPhotos`, when present, is an array. Its create/update/delete delivery logic does not write `receiptPhotoJobs` intents.
- `src/services/providers/FirestoreVehicleDocumentProvider.ts` contains direct `setDoc`, `updateDoc`, and `deleteDoc` methods without receipt-photo intent creation or the versioned outbox contract. The active repository factory inspected above does not select this provider. Do not treat these methods as a supported writer without a separate reachability audit.
- The `VehicleDocuments` page does not use the shared `ReceiptPhotoUploader`, but it has a separate active attachment flow: it calls `savePhotoLocal`, stores the returned ref in page state, and includes `receiptPhotos` in the create/update payload. This is corrected by the follow-up reachability audit in `receipt-photo-reference-reachability-audit.md`. The page does not enqueue photo jobs or upload the blob to Cloud Storage.

**Required decision before registry implementation:** either formally exclude Vehicle Documents from receipt-photo ownership and reject/strip their `receiptPhotos` field, or implement the same atomic reference lifecycle for them. Silently counting them in the registry while their writers do not dual-write references would be unsafe.

## 4. Vehicle cascade and deletion behavior

- `src/services/maintenanceRecordOutboxAdapter.ts` contains a special branch for a missing Maintenance Record when its parent Vehicle exists, belongs to the same account, and has lifecycle `deleting`. It acknowledges the child delete as already handled by the parent collection drain. It returns before writing a photo delete intent.
- `firestore.rules` permits physical Maintenance Record deletion only for an owner when the parent Vehicle is in its deleting lifecycle (or an admin). Receipt-photo intent creation, by contrast, requires a matching Maintenance Record mutation receipt; intent deletion is denied.
- The parent cascade therefore cannot safely synthesize child delete intents after the child documents have been physically removed. This matches the gap described in `receipt-photo-cloud-cleanup-contract.md`.
- `src/services/providers/IndexedDBVehicleProvider.ts` handles local receipt blobs separately. PR #207 protects blobs with unfinished upload jobs, but this is not cloud Storage cleanup and does not create cloud reference-removal events.

## 5. Storage access inventory

| Operation | Inspected implementation | Trigger / authority |
|---|---|---|
| Local blob create | `photoService.savePhotoLocal` | ReceiptPhotoUploader and VehicleDocuments page; stores in Dexie |
| Local blob read | `photoService.getPhotoBlob` | Receipt-photo worker and preview resolver |
| Local blob delete | `photoService.deletePhotoLocal` | Worker after successful cloud delete; Vehicle cascade has separate Dexie cleanup logic |
| Cloud upload | `photoService.uploadPhotoCloud` | Receipt-photo worker after cloud intent claim |
| Cloud delete | `photoService.deletePhotoCloud` | Receipt-photo worker after cloud intent claim |
| Cloud read | `photoService.getPhotoCloudUrl` | Preview resolver through authenticated Storage SDK |

Storage Rules scope reads/writes to `users/{userId}/receiptPhotos/{photoId}`, enforce owner equality, and constrain upload size/MIME. Owner-only delete is permitted. These rules do not check Firestore reference counts or an asset deletion reservation; Storage Rules alone cannot prevent a client from deleting an object still referenced by another record.

## 6. Writer-to-lifecycle matrix

| Writer / mutation | Local Dexie job | Firestore intent | Storage side effect | Audit result |
|---|---:|---:|---:|---|
| Maintenance Record create | upload | upload | worker | Covered in active path |
| Maintenance Record update: add photo | upload | upload | worker | Covered in active path |
| Maintenance Record update: remove photo | delete | delete | worker | Covered in active path |
| Maintenance Record tombstone delete | delete | delete | worker | Covered in active path |
| Vehicle cascade physical child delete | no new child photo delete intent | none for cascade child | none for orphaned cloud object | Known orphan gap |
| Vehicle Document UI create/update/delete | none | none | none | Active UI creates local blobs/references, but job/intent lifecycle is not wired; see follow-up audit |
| Legacy direct Firestore Vehicle Document CRUD | none | none | none | Not selected by inspected factory; reachability unknown |
| Vehicle Document cloud snapshot materialization | snapshot data only | none | none | Read/materialization, not a user mutation |

## 7. Contract implications and next gates

1. Resolve whether Vehicle Documents are allowed to own receipt-photo references. This is a product/data-contract decision, not merely a worker implementation detail.
2. Keep Maintenance Record as the only supported receipt-photo owner until every additional owner has a proven atomic writer path.
3. A future registry must be updated by every active writer in the same atomic boundary as its owning record mutation, or by an equivalent trusted command with equivalent atomicity.
4. Vehicle cascade needs a trusted reference-removal protocol that works when child documents are drained as part of parent deletion; do not fake a child mutation receipt.
5. Registry backfill must scan all eligible cloud records, including any historical Vehicle Document references if they exist. Do not infer absence from local Dexie or from a partial query.
6. Before claiming this inventory is exhaustive, finish a repository-wide call-site audit for direct provider instantiation, direct Storage SDK calls, data import/migration code, and admin/manual operations. GitHub code search returned no usable results during this pass, so no negative claim is based on that search alone.

## 8. Scope and confidence

This is a source-based first-pass audit of the active repository factories, provider implementations, outbox adapters, receipt-photo worker/services, relevant hooks/components/pages, and Firestore/Storage Rules.

It is not yet a complete reachability audit of every import/call site or historical production record. No production Storage listing was performed, and no claims are made about the actual number of orphaned objects or historical shared references.

No runtime behavior or security rules were changed by this audit.
