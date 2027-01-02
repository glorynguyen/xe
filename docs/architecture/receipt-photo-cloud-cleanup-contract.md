# Receipt Photo Cloud Cleanup Contract

**Status:** Proposed — design only; no runtime, Firestore Rules, Storage Rules, index, deployment, or production-data changes.
**Baseline:** `main` at `b7ab3fc76e84dff443fb6b547011b29c05b29c76` (PR #207, 2027-01-02).
**Related:** `entity-sync-inventory.md`, `vehicle-delete-fence-contract.md`, `offline-sync-invariants.md`.

## 1. Problem statement

PR #207 prevents the local Vehicle cascade from deleting a receipt Blob while an upload job is pending, in flight, or blocked. It does not remove the corresponding remote Firebase Storage object when a Vehicle cascade physically removes its Maintenance Records.

The cloud lifecycle is intentionally stricter than the local one:

- Firestore `receiptPhotoJobs` intents are created atomically with a Maintenance Record mutation receipt.
- Firestore Rules deny client deletion of receipt-photo intents.
- Storage Rules allow the authenticated owner to delete an object at `users/{uid}/receiptPhotos/{photoId}`.
- Vehicle cascade physically deletes child Maintenance Record documents after the Vehicle enters its deleting lifecycle. That cascade does not produce a matching Maintenance Record mutation receipt for a new receipt-photo intent.
- The repository currently has client-side receipt-photo workers and a Cloudflare Worker for feedback email, but no Firebase Admin/Cloud Functions cleanup processor.

Therefore, simply enqueueing a client delete job during Vehicle cascade is not a valid implementation: the Firestore create rule rejects it, and deleting the Storage object without authoritative reference checks can break another record that still uses the same photo.

## 2. Invariants

A future implementation MUST preserve all of these:

1. **No premature deletion:** a Storage object is not deleted while any live cloud record references its `photoId`.
2. **No new references after reservation:** once deletion is reserved, no new Maintenance Record or Vehicle Document may attach that photo.
3. **Owner isolation:** every asset, reference, cleanup request, and worker action is scoped to the authenticated owner; one account cannot affect another.
4. **Idempotency:** retries after an ambiguous Storage response converge to the same terminal result.
5. **Fencing:** an expired or superseded cleanup lease cannot acknowledge or overwrite a newer claim.
6. **Upload/delete ordering:** cleanup cannot race an unfinished upload and accidentally leave an object after a completed delete, or delete a newly uploaded replacement.
7. **Graceful offline behavior:** client offline state does not erase cloud cleanup intent.
8. **Shared-reference safety:** deleting one parent does not delete a photo still referenced by another Maintenance Record or Vehicle Document.
9. **No trust in local cache:** Dexie reference counts and local job state are not authoritative for cloud deletion.
10. **Recoverability:** malformed metadata, partial migration, permission failures, and uncertain reference state fail closed (retain the object).

## 3. Why a query-then-delete Cloud Function is insufficient

A naive backend trigger could observe a deleted Maintenance Record, query remaining records for the same `photoId`, and delete the Storage object if none are found. This has a time-of-check/time-of-use race:

1. Cleanup queries and observes no remaining references.
2. Another client creates or updates a record referencing the same photo.
3. Cleanup deletes the Storage object after the new record has committed.

A grace period reduces the probability but does not establish correctness. A delayed scan is useful for garbage collection and repair, but it is not a substitute for a write/delete reservation protocol.

## 4. Proposed cloud contract

Introduce an owner-scoped Firestore asset registry, conceptually:

`receiptPhotoAssets/{photoId}`

Minimum fields (exact schema to be finalized during implementation):

- `userId`
- `photoId`
- `state`: `active | deletePending | deleting | deleted`
- `referenceCount` (or a canonical reference subcollection if a count alone is not sufficiently auditable)
- `revision`
- `createdAt`, `updatedAt`
- optional fenced cleanup lease: `claimToken`, `leaseExpiresAt`, `attemptCount`, `lastError`, `deletedAt`

Canonical reference identity should distinguish owner, record kind, and record ID, for example a deterministic key for `maintenanceRecord/{recordId}` or `vehicleDocument/{documentId}`. Do not treat a photo's presence in one local table as proof of cloud ownership.

### 4.1 Attach/reference transaction

Every cloud mutation that adds a photo reference must atomically:

1. Read the asset registry.
2. Reject attachment unless the asset is `active` (or create it under a defined first-upload protocol).
3. Add/update the canonical reference.
4. Update the owning record using its existing mutation receipt/revision contract.

If the Firestore transaction cannot atomically maintain the asset registry and the owning record, the implementation must use an equivalent trusted server command with the same atomicity. Do not silently update only one side.

### 4.2 Remove/reference transaction

Every mutation that removes a photo reference must atomically remove that canonical reference and update the owning record. When the last reference is removed, transition the asset to `deletePending` and record a durable cleanup request. The transition must prevent a concurrent attach from succeeding.

Vehicle cascade must use the same reference-removal contract for each child it physically removes. It must not synthesize a fake Maintenance Record mutation receipt or bypass existing revision/receipt validation.

### 4.3 Trusted cleanup processor

A trusted backend processor (Firebase Cloud Functions with Admin SDK, or an equivalent authenticated server-side service) should:

1. Claim only owner-scoped `deletePending` assets with a fenced token and bounded lease.
2. Re-check that the canonical reference set is empty and the asset revision/state still matches the claimed version.
3. Confirm there is no upload in progress or later upload generation that can recreate the object.
4. Delete the exact Storage object path for the owner and photo ID. Treat object-not-found as idempotent success.
5. Mark the asset `deleted` only if the same claim token and revision still hold.
6. Retry transient failures with bounded backoff; surface permanent failures for repair.
7. Never accept a client-supplied arbitrary Storage path.

The server processor must use least-privilege Admin credentials and must validate document ownership and schema before acting. Admin SDK bypasses Firestore/Storage Rules, so equivalent authorization and state checks must be explicit in server code.

## 5. Upload lifecycle and identity

The existing upload intent and local Blob lifecycle must be reconciled with the asset registry before implementation:

- The first successful upload must establish/activate the asset generation.
- A delete reservation must fence future uploads for that generation.
- Re-uploading the same `photoId` after deletion must either be prohibited or use a new generation/object identity. Reusing the same object path without generation fencing is unsafe.
- Cloud intent `completed` is not by itself proof that a Storage object is still present or that no later upload recreated it.
- Local and cloud job IDs/claim tokens remain distinct; a local lease token must never be reused as a cloud or server cleanup token.

## 6. Migration and compatibility

Before enforcing the registry:

1. Inventory all cloud writers for `receiptPhotos` on Maintenance Records and Vehicle Documents, including create, update, delete, import, recovery, and Vehicle cascade.
2. Determine whether historical records contain duplicate/shared photo references and whether orphan objects already exist.
3. Backfill asset/reference metadata from a complete owner-scoped cloud scan. Do not infer zero references from a partial page, cached snapshot, or failed query.
4. Keep legacy records readable during rollout.
5. Gate deletion until backfill completion is explicitly recorded for the owner; unknown or partially migrated state means retain the Storage object.
6. Deploy in additive stages: schema/read support, writer dual-write, backfill/verification, server cleanup in dry-run, then deletion enablement.

Do not enable destructive cleanup as part of the initial schema or Rules rollout.

## 7. Required verification

The implementation is not ready until Emulator and Storage integration tests prove:

- Two records share one photo; deleting either one retains the object.
- Deleting the last reference schedules exactly one cleanup.
- Concurrent attach versus last-reference removal has a deterministic winner; no committed record points to a deleted object.
- Vehicle cascade removes multiple child references and preserves photos referenced outside the cascade.
- Pending/in-flight upload versus delete reservation is fenced.
- A stale cleanup lease cannot mark a newer generation deleted.
- Storage delete succeeds, then response is lost; retry converges without error.
- Object already missing is treated as idempotent success.
- Wrong-account references and forged cleanup requests are rejected.
- Incomplete migration, malformed references, and query failures fail closed.
- A new upload cannot recreate an object after deletion reservation without a new generation.
- A backend retry after restart resumes from durable state.

Tests must exercise the real Firestore and Storage emulators where supported, not only mocked helper functions.

## 8. Decision and next implementation gate

**Do not add a client-side Vehicle-cascade delete intent under the current Rules. Do not add a Storage delete call to the cascade path.**

The next implementation gate is a focused source audit of every cloud writer that can add/remove `receiptPhotos`, followed by a concrete asset/reference schema and a migration plan. Only after that review should a runtime PR introduce the registry, dual-write contract, server cleanup processor, Rules, and Emulator tests.

This proposal does not authorize deleting any existing cloud photo or changing production infrastructure.
