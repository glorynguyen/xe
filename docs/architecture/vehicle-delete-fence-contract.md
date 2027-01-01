# Vehicle delete fence contract

**Status:** Client-only tombstone implementation. No Firebase Functions or other trusted backend is required.
**Scope:** Owner-authorized transition of a remote Vehicle to a durable tombstone, followed by bounded client-side deletion of its existing cloud child records.

## Safety model

Firestore Rules cannot enumerate every document in several collections and prove a recursive cascade is complete. Therefore a client must never physically delete the Vehicle parent after a best-effort child cleanup.

The remote Vehicle lifecycle is:

- `active`: normal reads and mutations are allowed.
- `deleting`: the parent is retained as a tombstone, hidden from normal Vehicle UI reads, and cannot be updated or receive new/updated children.

The owner performs an atomic Firestore transaction that changes `active` to `deleting`, writes a random `deleteOperationId`, writes server timestamp `deleteRequestedAt`, and increments the monotonic `revision`. Rules validate this one-way transition. The operation ID on the parent is the durable recovery marker; no browser-only storage or server receipt is required.

## Rules invariants

1. A Vehicle can be created only as `active` at revision 1.
2. A normal Vehicle update requires the parent to remain active, preserves ownership and deletion metadata, and increments revision exactly once.
3. Only the owner can perform the one-way `active` → `deleting` transition. The transition may change only lifecycle metadata and revision; the delete operation ID must be non-empty and bounded, and the deletion timestamp must be the server request time.
4. Client deletion of a Vehicle parent is denied to owners and admins.
5. Every vehicle-bound child create/update requires an existing parent with matching owner and active lifecycle. Child `userId` and `vehicleId` are immutable.
6. Owner child deletion remains allowed while the parent is deleting, so the client can drain records.
7. User-wide custom reminder types without `vehicleId` are not children of a Vehicle and are preserved.
8. Unknown lifecycle values and missing/foreign parents fail closed. Legacy parents without a lifecycle field are interpreted as active.
9. Legacy numeric child `vehicleId` values remain eligible for cleanup; new child writes still require a stable string remote Vehicle ID.

## Client cascade and recovery

The Firestore Vehicle provider performs these steps:

1. Read the parent in a transaction and verify the authenticated account owns it.
2. If active, atomically create the tombstone. If already deleting, reuse its persisted operation ID; never replace it.
3. Drain all eight Vehicle-scoped child collections: `oilChanges`, `maintenanceRecords`, Vehicle-scoped `reminderTypes`, `inspectionChecklistStates`, `inspectionLogs`, `vehicleDocuments`, `fuelRecords`, and Vehicle-scoped `parts`.
4. Scope every query by both `userId` and `vehicleId`; query both string and canonical numeric legacy ID representations.
5. Delete at most 450 documents per batch, await commits, and re-query until each collection is empty.
6. Never delete the Vehicle parent. If the app closes or a batch fails, the next Vehicle subscription sees the tombstone and resumes cleanup with the same operation ID.

The UI provider filters tombstones from ordinary Vehicle lists. Child writes are fenced by Rules immediately after the tombstone transaction commits. Child deletes remain owner-authorized. Account-wide Parts and user-wide ReminderTypes are not included in a Vehicle cascade.

## Limitations and operational notes

- The parent document remains permanently in Firestore. This is intentional, not an incomplete physical deletion.
- The cleanup is client-driven. If the owner never opens the app again after an interrupted cleanup, remaining child documents can remain until the owner returns and cleanup resumes.
- Firestore Rules do not guarantee that a malicious or obsolete client will execute cleanup; they guarantee that it cannot add/update Vehicle-bound child data after the tombstone.
- This design does not claim a cross-collection transaction or exactly-once delivery.
- Fuel Records and Vehicle-scoped Parts are included in the remote Vehicle cascade. Receipt-photo binary blobs remain outside this Firestore child-document cascade and follow their separate durable cleanup lifecycle.
- The local IndexedDB Vehicle cascade is a separate offline-first transaction. Authenticated Vehicle and child mutations are journaled through the account outbox; remote parent tombstoning and cloud child draining remain the Firestore provider's responsibility.

## Verification contract

Firebase Emulator and browser regression coverage must prove:

- owner can reserve an active Vehicle and revision increments once;
- non-owner cannot reserve another account's Vehicle;
- a deleting Vehicle cannot be updated or returned to normal UI reads;
- child creates are rejected after reservation in all eight Vehicle-scoped child collections; the Rules suite also exercises update rejection for oilChanges, maintenanceRecords, reminderTypes, inspectionChecklistStates, inspectionLogs, and vehicleDocuments. Fuel Record and Parts updates use the same shared active-parent guard, but do not yet have a dedicated post-reservation update regression case;
- owner child deletes remain allowed after reservation;
- more than 450 children drain in bounded batches and are re-queried;
- retry reuses the stored operation ID and does not increment revision again;
- user-wide reminder types, account-wide Parts, and other accounts' records remain untouched;
- direct client parent deletion is denied for owners and admins.

## Decision record

The accepted deletion semantics are **client cascade + permanent Vehicle tombstone**. Firebase Functions, callable endpoints, server-side receipts, Cloudflare Workers, and physical parent deletion are not part of this design. Production Rules must be deployed before relying on the updated UI; until then, the currently deployed parent-delete fence remains in force.
