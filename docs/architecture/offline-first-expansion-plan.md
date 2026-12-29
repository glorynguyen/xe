# Offline-First expansion plan: all remaining vehicle data

**Status:** Approved scope; implementation plan and source-level findings only.  
**Branch:** `feat/offline-first-completion-batch`  
**Base:** `main` at `28b00cb47a27a0929f0c3c3f37f61fbd1b33d1c1`

## Approved expansion

Extend the Dexie-first, durable-outbox architecture to:

- Vehicle Documents
- Fuel records
- Parts inventory
- Legacy oil-change rows

Keep existing Vehicle, Maintenance Record, custom ReminderType, Inspection, and receipt-photo behavior intact. Do not add Firebase Functions. Do not broaden to unrelated data.

## Source-level findings

1. `vehicleDocumentOutboxAdapter.ts` and local Vehicle Document outbox writes already exist. The account worker now replays those persisted operations and the App runtime observes their retry deadlines and new pending intents. The repository still selects direct Firestore while online, and cloud snapshots are not materialized into Dexie; this is a partial enablement, not full convergence.
2. Fuel records are local-only in `useFuelRecords.ts`; their current write boundary writes directly to `fuelRecordsTable` under the IndexedDB mutation lock. There is no account outbox adapter or Firestore rules match for `fuelRecords`.
3. Parts inventory is local-only in `useParts.ts`; its create/update/quantity-adjust/delete actions write directly to `partsTable`. There is no account outbox adapter or Firestore rules match for `parts`.
4. Legacy oil changes have both IndexedDB and Firestore providers. Their current Firestore mutations use direct `addDoc/updateDoc/deleteDoc`, not the durable outbox. Local oil-change primary keys are auto-increment numbers; Firestore document IDs are strings.
5. The current returning-account legacy recovery deliberately excludes legacy oil changes, Fuel, and Parts. The explicit `claimUnclaimedLocalData` path can claim them only after the user chooses to claim device data, but `hasUnclaimedLocalData` and sync-status discovery currently omit these tables, so a device containing only these entities may not surface the ownership decision. This must be fixed before syncing them.
6. The current Vehicle delete cascade must be audited for all four collections. A child collection cannot be considered synchronized merely because its local row is deleted.
7. Firestore Rules currently define `oilChanges` and `vehicleDocuments`, but do not define `fuelRecords` or `parts`; unmatched paths are denied by default. Existing oil-change rules do not yet express the same revisioned receipt/tombstone contract as Maintenance Records.
8. `App.tsx` automatically invokes both local and Firestore `oilChanges` → `maintenanceRecords` migrations on startup/sign-in. These are implicit domain conversions and conflict with the approved requirement to preserve legacy oil-change rows as a distinct entity; automatic invocation has been removed. The migration utility remains available for a future explicit, user-approved migration workflow.

## Entity and identity policy

- Keep `oilChanges` as a distinct legacy entity/collection in this rollout. Do not silently convert these rows into Maintenance Records: that would change the domain representation and can duplicate historical service events. Any later consolidation needs an explicit migration with deduplication evidence.
- Keep local primary keys unchanged. Use the existing account/entity/local-ID ↔ remote-ID identity map; never infer that a local key is a Firestore key.
- For Fuel and Parts, persist stable remote identity and operation identity before first delivery. Retries must reuse them.
- For Parts quantity changes, define and test the conflict contract before enabling replay. Do not blindly replay stale absolute quantities or convert an adjustment into an unsafe increment.
- For all vehicle children, require an active, owner-matched remote Vehicle parent on create/update. Deletes must remain replayable during the parent's deleting lifecycle.
- Preserve user-wide vs vehicle-scoped semantics exactly as the current domain types define them.

## Required implementation slices

### A. Enable Vehicle Documents safely
- Verify local create/update/delete are atomic with identity mapping and outbox intent.
- Keep the adapter enabled only for already-journaled operations; complete repository migration and snapshot validation before marking the entity fully converged.
- Add owner-scoped cloud snapshot materialization and pending-intent protection if missing.
- Replace dormant invariant S6 with explicit enabled-adapter coverage.

### B. Fuel records
- Move hook mutations behind a repository/provider boundary.
- Add atomic Dexie entity + identity + outbox transactions.
- Add an idempotent Firestore adapter with strict payload/owner/parent validation and durable delete semantics.
- Add account-scoped snapshot reconciliation and restart/reconnect scheduling.

### C. Parts inventory
- Move hook mutations behind a repository/provider boundary.
- Treat add, update, quantity adjustment, and delete as explicit domain operations.
- Define revision/conflict semantics for concurrent quantity changes; never use blind non-idempotent increments on replay.
- Add atomic local intent, Firestore adapter, snapshot reconciliation, and account runtime integration.

### D. Legacy oil changes
- Retire connectivity-selected direct Firestore writes in favor of Dexie-first mutations and outbox replay.
- Preserve numeric local IDs and persist Firestore ID mappings.
- Support existing cloud `oilChanges` documents and older local rows without generating duplicate historical events.
- Decide/implement explicit migration behavior for rows currently owned by `local`; never silently attribute device-local history to the first account that signs in.
- Keep oil-change history distinct from Maintenance Records during this rollout.

### E. Cross-cutting lifecycle and integrity
- Extend account ownership claim/recovery, sync status, cache clear, cloud download, and transaction table scopes for the new entities.
- A cloud download must not clear or overwrite pending local operations.
- Vehicle deletion must preserve local atomic cascade and remote tombstone/dependency ordering across every synchronized child collection.
- Ensure logout/account switch stops old-session replay and prevents cross-account materialization.
- Preserve bounded batch size, single-flight lease fencing, same-entity ordering, explicit cross-entity dependencies, and ambiguous-outcome idempotency.

## Firestore Rules and deployment boundary

The Rules source needs owner-only, parent-aware rules for `fuelRecords` and `parts`, plus appropriate tombstone/revision constraints for the expanded replay contract. Existing `oilChanges` and `vehicleDocuments` rules must be reviewed against their adapters. Rules changes may be included in this PR for review and Emulator testing, but must not be deployed to production by this work. No Firebase Functions, production Rules/Indexes/Storage/Hosting deployment, or other infrastructure mutation is authorized by this plan.

## Required verification before declaring complete

- Dexie real IndexedDB transaction rollback for each mutation and each identity/outbox insert.
- Schema migration from every supported prior DB version, proving no implicit owner claim and no outbox rows created by schema upgrades.
- Per-entity create/update/delete and stable retry identity.
- Account A/B isolation, logout/login same UID, account switch during remote request, and multi-tab single-flight.
- Vehicle parent create dependency, child create/update/delete ordering, Vehicle tombstone cascade, and no orphan child delivery.
- Parts concurrent quantity changes and conflict recovery.
- Cloud snapshot vs pending local write/delete/tombstone races.
- Queue > batch limit, retry deadline, expired lease, ambiguous remote outcome, network interruption, and app restart.
- Firebase Emulator integration for every new adapter and Rules path.
- Browser offline → local mutation → reconnect → cloud verification for each UI workflow.
- Full typecheck, lint, build, unit suite, Emulator suite, and E2E on the final PR head SHA.

## Explicit non-goals

- No Firebase Functions.
- No silent conversion of oil changes into Maintenance Records.
- No weakening or deleting existing tests to make CI green.
- No automatic ownership assignment of unclaimed device-local history.
- No production deployment from this branch.


## Implementation progress

- [x] Create expansion plan and record architecture findings.
- [x] Vehicle Documents: Dexie-first repository, outbox replay, owner-scoped snapshot reconciliation, tombstone/watermark handling, local-ID collision protection, account runtime.
- [x] Fuel Records: atomic Dexie create/delete, revisioned Firestore receipt/tombstone adapter, account snapshots, account runtime, explicit-claim migration, cache/download lifecycle, Vehicle cascade.
- [x] Parts: atomic Dexie create/update/absolute quantity adjustment/delete, revision conflict handling, idempotent Firestore adapter, account-wide and Vehicle-scoped support, snapshots, account runtime, explicit-claim migration, cache/download lifecycle, Vehicle cascade.
- [x] Legacy Oil Changes: preserve numeric local IDs and distinct `oilChanges` collection, Dexie-first CRUD/outbox, revisioned adapter, snapshot reconciliation, explicit-claim migration, cache/download lifecycle, Vehicle cascade; remove automatic startup/sign-in conversion.
- [x] Extend Firestore Rules for Fuel, Parts and legacy Oil Changes; no production deployment.
- [x] Enable account-worker dispatch, retry scheduling, account lifecycle and Vehicle cascade ordering for all four entities.
- [x] Replace compound `[userId+entityType+localId+sequence]` dependency/pending queries with account-scoped filtered scans to avoid missing unresolved operations.
- [x] Add unit tests and dedicated Emulator/real IndexedDB jobs for the new adapters, snapshots and atomic mutations.
- [ ] Final CI run on the latest branch SHA: full unit suite, real IndexedDB tests, Firebase Emulator tests, typecheck, lint and build.
- [ ] Review CI findings, fix root causes, rerun full CI and offline/reconnect E2E on the exact final SHA.
- [ ] Complete final adversarial architecture review before requesting user review.

Implementation is in place for all four approved entity families. It is not ready for user review until the final CI and Emulator/E2E checks are green on the same head SHA.
