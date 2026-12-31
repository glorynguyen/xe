# Vehicle conflict resolution UI: audit and acceptance contract

## Purpose

Expose the already-proven Vehicle conflict coordinators through a safe, explicit user workflow. This document is the implementation gate for the first UI slice; it does not expose UI or change sync behavior by itself.

The first release is intentionally limited to blocked Vehicle update operations. Other entity types, automatic merging, and remote deletion reconciliation remain out of scope.

## Repository audit (main at `69e2959ed809367020a6155fd7ea59505d08e532`)

### Existing capabilities

- `syncOutboxTable` stores account-scoped operations with `status`, `blockedReason`, immutable `payload` / `baseRevision`, dependencies, lease metadata, and terminal resolution metadata.
- `vehicleConflictResolution.ts` contains low-level supersede/rebase primitives. These are not UI coordinators and must not be called directly by the UI.
- `vehicleConflictDiscard.ts` implements server-only Discard: read exact blocked operation, fetch the authoritative Vehicle with `getDocFromServer`, validate owner/lifecycle/revision, then atomically supersede the intent and materialize the snapshot in Dexie. A best-effort server reread follows the local commit.
- `vehicleConflictRebase.ts` implements two-phase Rebase:
  1. `prepareVehicleConflictRebase` validates the blocked operation, local identity and row, then fetches the server-authoritative Vehicle for review without writing IndexedDB.
  2. `commitVehicleConflictRebase` re-reads the server, requires the reviewed revision to remain unchanged, and atomically creates a fresh pending operation, supersedes the old intent, materializes the authoritative snapshot plus explicitly confirmed fields, and advances the identity watermark.
- `superseded` is distinct from `acknowledged`; old intent is retained for audit and is not replayed.
- The account worker drains pending operations and acknowledges the replacement through the normal outbox path. UI code must not write to Firestore directly or create an alternate delivery path.
- `AppContent` is the authenticated application shell and already owns global overlays. `BottomNav` has a persistent More menu on authenticated pages, making it a suitable global entry point without inventing another page route.
- `Today` is the default signed-in landing surface and can provide a discoverable warning when blocked work exists.

### Current gaps

- No user-facing list of blocked Vehicle operations.
- No local-vs-server comparison view.
- No explicit user confirmation flow for Discard or Rebase.
- No visible lifecycle for a replacement operation after Rebase (pending, retrying, acknowledged, or blocked again).
- Existing coordinator tests prove service-level safety, but not the full user journey from a real worker conflict through review, resolution, replay, and final ACK.

### Integration boundaries

- Add a read-only account-scoped query/subscription for blocked Vehicle update operations. Prefer Dexie `liveQuery`; always scope by the currently authenticated UID and re-evaluate on account/session change.
- Mount one conflict-center surface from `AppContent`. Add an entry in the existing BottomNav More menu with a count badge; show a compact warning on Today while one or more eligible conflicts remain.
- Keep Firestore reads and Dexie mutations inside the existing Discard/Rebase coordinators. The component may call Prepare for review and Commit after confirmation, but must not duplicate coordinator validation or use the lower-level primitives.
- Keep UI state (selected operation, prepared review, editable confirmed fields, generated replacement operation ID, pending/error state) in the UI layer. Capture UID and auth-session generation at the beginning of each action.
- Never render another account's operations, and clear selected review state immediately when UID/session changes or the modal closes.
- Display `blockedReason` as bounded, plain text; do not render raw payloads or arbitrary error strings as trusted HTML.
- Use an explicit allowlist of user-editable Vehicle fields from the existing Vehicle update contract. Never expose `userId`, revision/lifecycle fields, identity data, operation metadata, or arbitrary payload keys as editable fields.

## User experience contract

### Conflict list

Each item identifies the Vehicle by its local display name and model, shows when it was blocked, the base revision and current status, and a short safe reason. The list contains only current-account Vehicle update operations with `status === 'blocked'`. Superseded and acknowledged operations are history, not actionable conflicts.

An empty state explains that no Vehicle conflicts need attention. A loading state and a recoverable local-read error are required.

### Review

Selecting a conflict opens a detail view that shows:

- The original operation's creation time, base revision, attempt count, and safe blocked reason.
- The current local Vehicle values.
- The exact server-authoritative snapshot returned by Prepare, including its revision and a visible indication that it was read from the server.
- A field-level comparison for supported user-editable fields.
- A clear statement that no automatic merge is performed.

Do not imply that the server snapshot is locked. If Rebase Commit detects a changed server revision, discard the stale review and require a fresh Prepare and user review.

### Discard

- Explain that Discard abandons this blocked local update and restores the local Vehicle from the server-authoritative snapshot.
- Require a deliberate confirmation step before invoking the Discard coordinator.
- Disable the action when offline; cached data is not sufficient.
- Show success only after the coordinator resolves. On failure, preserve the conflict and show a recoverable error.
- Missing/deleting remote Vehicles and unresolved descendants remain blocked with a clear explanation; do not silently turn these into deletion or cascade actions.

### Rebase

- Show local and authoritative values side by side.
- Let the user explicitly select/edit supported replacement fields. Do not auto-merge, silently prefer local, or silently prefer cloud.
- Require explicit confirmation of the resulting replacement values.
- Generate one new operation ID for the confirmed intent and reuse that exact ID/payload/reviewed revision for any retry after an uncertain local result.
- Invoke the two-phase Rebase coordinator. If the server revision changed after review, return to review with a fresh server snapshot; never commit stale choices automatically.
- After successful local commit, show that the old operation is Superseded and the new operation is Pending Sync. Do not label it Synced until the worker records ACK.
- If replay later blocks the replacement, show it as a new conflict with its new operation ID and base revision.

### Session, network, and dependency behavior

- On sign-out, account switch, or same-UID auth-session generation change, close the surface, clear all review/form state, and ignore late callbacks.
- No Discard or Rebase server review/commit is allowed while offline. The original blocked operation remains unchanged.
- If an unresolved transitive descendant or another unresolved operation for the same Vehicle prevents resolution, disable the action and explain that dependent work must be resolved first.
- A superseded prerequisite is never treated as acknowledged.
- Do not promise that a session change cancels a Firestore request already sent. The UI must prevent stale local follow-up actions and refresh its account-scoped state.

## Acceptance tests (required before UI is enabled)

### Query and visibility

1. A blocked Vehicle update for the signed-in UID appears in the conflict list.
2. Blocked operations belonging to another UID never appear, including after logout/login and same-UID reauthentication.
3. Pending, in-flight, acknowledged, and superseded operations are not presented as actionable conflicts.
4. Multiple blocked Vehicles appear independently; resolving one does not hide or mutate another.
5. Dexie changes update the count/list without requiring a full page reload.
6. Empty, loading, and local query failure states are accessible and recoverable.

### Review safety

7. Opening a conflict calls Prepare and displays the exact server snapshot/revision returned by the coordinator.
8. A local-only or cached snapshot is never presented as authoritative.
9. The comparison omits reserved sync/security fields and supports only the explicit editable-field allowlist.
10. Closing the review or changing auth session clears the prepared snapshot and unsaved edits.
11. A missing, foreign-owned, deleting, malformed, or non-advancing remote snapshot produces a safe error and no local mutation.

### Discard

12. Discard requires a second explicit confirmation and calls only the authoritative Discard coordinator.
13. Successful Discard marks the old intent Superseded, materializes the authoritative snapshot, and removes it from the actionable list.
14. A network/server-read failure, unresolved descendant, stale snapshot, or session change leaves the original operation and local Vehicle unchanged.
15. Repeating Discard after an uncertain result is idempotent and does not regress the local revision watermark.

### Rebase and replay

16. Rebase requires explicit user-confirmed replacement fields; no implicit merge or old-payload replay is allowed.
17. A successful Rebase creates exactly one new operation ID, retains the old immutable intent as Superseded, and atomically materializes the confirmed base plus selected fields.
18. A server revision change between Prepare and Commit aborts the commit, creates no replacement operation, and requires a fresh review.
19. A session change during Prepare/Commit prevents stale UI state from committing or being shown to the next session.
20. Retrying an uncertain commit with the same operation ID and identical intent is idempotent; a different intent with the same ID fails closed.
21. Unresolved dependencies/descendants prevent resolution and remain intact.
22. After commit, the UI says Pending Sync until the normal worker ACKs the replacement; after ACK it shows Synced, and if the replacement blocks again it becomes a new actionable conflict.

### End-to-end proof

23. In two independent Playwright browser contexts against Firebase Emulator, create a real revision conflict through the production provider/worker, open the conflict UI on the losing device, and complete Discard. Verify the losing Dexie row converges to the authoritative remote snapshot and the old intent is Superseded.
24. Repeat with Rebase: explicitly change a supported field, commit, let the production worker replay, and verify the remote revision advances once, the replacement is ACKed, and the old operation remains immutable and Superseded.
25. Race another device's remote update between Prepare and Commit; verify the UI requires a new review and does not create a replacement from stale data.
26. Switch auth session while the conflict surface is open; verify no old account data, local mutation, or stale toast leaks into the new session.

## Non-goals for this first UI slice

- Generic conflict resolution for Maintenance Records, Fuel Records, Parts, documents, or inspection entities.
- Automatic field merge, last-write-wins, or silent conflict dismissal.
- Remote Vehicle deletion/cascade recovery.
- Firestore Rules/Functions changes, production data mutation, or manual deployment.
- Extraction of a reusable Sync Core package.
