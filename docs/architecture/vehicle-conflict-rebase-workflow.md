# Authoritative Vehicle conflict Rebase contract

## Scope

Rebase is an explicit user decision to preserve selected local intent while applying it to a newer authoritative Vehicle revision. It is not an automatic merge, a last-write-wins rule, or a retry of the old operation. The old operation remains immutable and terminal; the replacement is a new operation with a new identity.

This contract is the required boundary for a future coordinator. The existing `rebaseBlockedVehicleOperation` function is only a Dexie outbox primitive; it does not fetch Firestore, validate the authenticated UID, materialize the authoritative base into the local Vehicle, or coordinate user confirmation.

## Required sequence

1. Capture both the authenticated UID and current auth-session generation before starting.
2. Load the exact blocked Vehicle update by operation ID. Validate account ownership, operation type/status, stable remote ID, absence of active lease metadata, and matching local identity/local row.
3. Fetch the Vehicle with a server-only Firestore read (`getDocFromServer`). Reject missing, foreign-owned, deleting, malformed, or non-advancing revisions.
4. Present that exact snapshot/revision to the user. The caller must produce an explicit replacement payload from the user's confirmed choices. Do not silently merge fields or reuse the old payload as if it had been reviewed.
5. Immediately before commit, re-read the Vehicle from the server. If its revision differs from the revision shown for confirmation, abort and require the user to review the newer snapshot. A cache read is not sufficient.
6. In one Dexie read/write transaction, with no network I/O:
   - revalidate authenticated UID, session generation, and the exact old blocked operation;
   - revalidate local/remote identity mapping and account-owned local row;
   - require all old explicit prerequisites to be acknowledged;
   - reject unresolved transitive descendants;
   - create exactly one replacement pending operation with a fresh operation ID, confirmed payload, and confirmed authoritative base revision;
   - mark the old operation `superseded`, `resolution: rebase`, and `supersededByOperationId`, preserving its original ID, payload, base revision, dependencies, and audit data;
   - materialize the confirmed remote snapshot into the same local Vehicle, then apply the confirmed replacement fields as the optimistic local state; advance the identity-map remote revision to the confirmed base revision.
7. Abort the entire transaction if any validation fails or the session changes. The old operation must remain blocked and no replacement operation or partial local snapshot may persist.

## Idempotency and concurrency

- Generate the replacement operation ID once, before commit. If the caller retries after an uncertain local result, it must reuse the same operation ID, payload, and base revision.
- Same replacement ID + same immutable intent returns the same logical result. Reusing the ID with different payload, base revision, owner, Vehicle, or operation kind fails closed.
- A retry after the old operation is already marked as a Rebase resolution must verify that its recorded replacement ID points to the exact matching replacement row. It must not create another row.
- Never mutate the old operation ID, payload, base revision, or dependency list.
- Never treat a superseded prerequisite as acknowledged. Existing dependents must be resolved before rebasing the parent.
- A remote write can still occur after the final server read. Firestore and IndexedDB do not share a distributed transaction. The replacement's normal revision check must block it if the remote base has advanced; the UI must then request a fresh review rather than silently retrying.
- Auth-session generation is client-side fencing. It cannot cancel a Firestore read already sent or provide server-side fencing for a request already accepted.

## Explicit non-goals

- No automatic field-level merge policy.
- No generic rebase of non-Vehicle entities.
- No remote Firestore mutation during Rebase; the replacement is delivered later by the existing outbox worker.
- No Firestore Functions, Rules changes, production data mutation, or deployment.
- No UI exposure until the coordinator, rollback behavior, multi-device race, and retry semantics are verified against real IndexedDB and Firebase Emulator.
