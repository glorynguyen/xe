# Vehicle conflict Discard contract

## Scope

Discard is an explicit user decision to abandon one blocked Vehicle update and restore the
local Vehicle cache from a server-confirmed snapshot. It is not a remote mutation and must
not be presented as complete when the authoritative snapshot cannot be fetched or safely
materialized.

## Required sequence

1. Capture the current authenticated session generation.
2. Read the blocked operation from Dexie to resolve its immutable remote Vehicle ID.
3. Fetch that exact Vehicle with a server-only Firestore read. Cache-only data is not
   authoritative enough to discard local intent.
4. Validate owner, active lifecycle, and revision.
5. In one Dexie read/write transaction:
   - revalidate the session and the exact blocked operation;
   - validate its local/remote identity mapping and account-owned local row;
   - reject unresolved transitive dependent operations;
   - mark the original operation `superseded` with resolution `discard`, preserving its
     operation ID, payload, base revision, dependency list, and audit metadata;
   - materialize the fetched snapshot into the same local Vehicle and advance the identity
     map watermark.
6. Abort the entire transaction if the snapshot is stale, another unresolved operation
   would be overwritten, or the session changes at any point.

Network I/O must happen before opening the Dexie transaction. The transaction must not
perform Firestore reads or writes.

## Idempotency and concurrency

- Repeating Discard for an operation already resolved as `discard` re-fetches the server
  snapshot and re-runs monotonic materialization. It cannot regress a newer local watermark.
- A Rebase-resolved operation is not eligible for Discard.
- The old operation's immutable intent is retained; it is never rewritten or deleted.
- An unresolved dependent operation prevents Discard. A superseded prerequisite is not
  equivalent to an acknowledged prerequisite.
- A session change after the server read but before or during the Dexie transaction aborts
  local resolution. It cannot cancel a Firestore read already sent.
- The fetched snapshot is authoritative at read time, not a lock on the remote document.
  After the atomic Discard commit, the coordinator performs a best-effort server re-read. This
  catches a newer listener event that may have been skipped while the old operation was still
  blocked. That follow-up materialization is session-fenced; a failed refresh does not undo an
  already committed Discard. The owner-scoped listener handles later writes. Discard does not
  claim a distributed linearizable transaction across Firestore and IndexedDB.

## Explicit non-goals

- No automatic merge or last-write-wins policy.
- No deletion reconciliation; a missing or deleting remote Vehicle requires a separate
  explicit workflow.
- No UI exposure until this coordinator and its failure states are proven.
- No Firestore Rules, Functions, production data, or deployment changes.
