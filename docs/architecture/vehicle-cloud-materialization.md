# Vehicle cloud-to-Dexie materialization

## Scope

This phase mirrors owner-scoped Firestore Vehicle snapshots into the account's
IndexedDB cache. It is a one-way cache operation only.

It does not:
- change the online Vehicle CRUD provider;
- acknowledge or replay outbox operations;
- activate a background worker or reconnect listener;
- delete remote records or alter Firestore Rules, indexes, Storage, or Hosting.

## Reconciliation contract

- Every snapshot must belong to the authenticated account and have a valid
  non-negative revision.
- A remote document ID is associated with one numeric local Vehicle ID through
  `syncIdentityMap`. Repeated snapshots reuse that identity rather than creating
  duplicate rows.
- Existing rows are updated only when their identity belongs to the same account,
  no non-acknowledged Vehicle outbox operation exists, and the incoming revision
  is not older than the locally materialized revision.
- Pending, in-flight, and blocked local intent wins over a remote snapshot. The
  materializer never clears or acknowledges that intent.
- If a remote document has no identity but an account-owned legacy Vehicle row
  also lacks a verified identity, new cloud rows are skipped. The system must not
  guess a match from nickname/model and create duplicate vehicles.
- A Firestore tombstone (`lifecycle: deleting`) marks the mapped local row as
  deleting so Dexie-backed offline reads hide it. Pending local intent still wins;
  the mirror does not enqueue a second delete or mutate child records.
- The entire snapshot batch is applied in one Dexie transaction. Invalid ownership,
  lifecycle, or revision data aborts the transaction rather than partially applying
  the batch.

## Verification

The Firebase Emulator Playwright suite covers:
- first cloud materialization and identity creation;
- repeated snapshots and reload without duplicate local rows;
- a newer remote revision updating the cached Vehicle;
- an older remote revision being ignored;
- pending local outbox intent surviving remote create/update snapshots;
- unmapped legacy account data blocking potentially duplicative cloud inserts.

This is not yet end-to-end offline sync. Online CRUD still writes directly to
Firestore, the outbox worker remains dormant, and reconnect replay is not enabled.
