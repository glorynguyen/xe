# Offline sync write-path inventory

**Status:** Source-level inventory; no runtime behavior changed.
**Baseline:** `main` after merge of PR #93.
**Purpose:** Establish the complete IndexedDB mutation surface that must be instrumented before enabling an offline-to-cloud outbox.

## Scope

The current account-sync contract from `docs/architecture/offline-sync-audit.md` covers:

- Vehicles
- Maintenance records
- Custom reminder types
- Inspection checklist state
- Inspection logs
- Vehicle documents

Explicitly out of scope for account sync in this phase:

- Fuel records
- Parts inventory
- Legacy oil-change rows
- Receipt-photo blobs (the `receiptPhotos` table); metadata references on maintenance/document records do not upload blob bytes.

Do not silently widen this contract.

## Confirmed local mutation entry points

All paths below were read from the current `main` source. UI pages should call hooks/repositories rather than writing these tables directly.

| Entity | Local write API | Source | Operations |
| --- | --- | --- | --- |
| Vehicle | `addVehicle`, `updateVehicle`, `deleteVehicle` | `src/services/providers/IndexedDBVehicleProvider.ts` | Create, update, delete |
| Maintenance record | `addMaintenanceRecord`, `updateMaintenanceRecord`, `deleteMaintenanceRecord` | `src/services/providers/IndexedDBMaintenanceRecordProvider.ts` | Create, update, delete |
| Custom reminder type | `create`, `update`, `delete` | `src/services/providers/IndexedDBReminderTypeProvider.ts` | Create, update, delete; default reminder types are not user mutations |
| Inspection checklist | `saveChecklistState`, `clearChecklistState` | `src/services/providers/IndexedDBInspectionProvider.ts` | Upsert, delete |
| Inspection log | `addInspectionLog`, `deleteInspectionLog` | `src/services/providers/IndexedDBInspectionProvider.ts` | Create, delete |
| Vehicle document | `addVehicleDocument`, `updateVehicleDocument`, `deleteVehicleDocument` | `src/services/providers/IndexedDBVehicleDocumentProvider.ts` | Create, update, delete |

### Public call paths

| Hook | Exposed mutation methods | Provider/repository |
| --- | --- | --- |
| `useVehicles` | `addVehicle`, `updateVehicle`, `deleteVehicle` | `VehicleRepository` |
| `useMaintenanceRecords` | `addMaintenanceRecord`, `updateMaintenanceRecord`, `deleteMaintenanceRecord` | `MaintenanceRecordRepository` |
| `useReminderTypes` | `createCustomType`, `updateReminderType`, `deleteReminderType` | `ReminderTypeRepository` |
| `useInspectionData` | `saveCheckedItems`, `clearCheckedItems`, `addInspectionLog`, `deleteInspectionLog` | `InspectionRepository` |
| `useVehicleDocuments` | `addDocument`, `updateDocument`, `deleteDocument` | `VehicleDocumentRepository` |

The hooks switch provider on `online`/`offline` events and resubscribe to the selected provider. They do not currently create a mutation journal or replay IndexedDB writes on reconnect.

## Transaction and identity observations

### Mutations that are currently separate table operations

- Vehicle create: one `vehiclesTable.add`.
- Vehicle update: read ownership, then `vehiclesTable.update`.
- Maintenance create/update/delete: individual table operations.
- Reminder type create/update/delete: individual table operations.
- Checklist save/clear: individual table operations.
- Inspection log create/delete: individual table operations.
- Vehicle document create/update/delete: individual table operations.

These are not currently atomic with any sync intent because no outbox exists. The future implementation must place the entity mutation and corresponding outbox write in one Dexie read-write transaction. Ownership checks and any required identity-map writes must be part of the same transaction where they affect the mutation's correctness.

### Vehicle deletion is a special multi-table operation

`IndexedDBVehicleProvider.deleteVehicle` already uses one Dexie read-write transaction spanning vehicles, legacy oil changes, maintenance records, reminder types, inspection state/logs, vehicle documents, fuel records, parts, and receipt-photo blobs.

It removes the vehicle's local children and cleans up receipt-photo blobs only when no remaining maintenance/document record references them. Instrumentation must preserve this local atomicity. It must not turn the cascade into a sequence of independent local commits.

The corresponding Firestore provider separately queries and batch-deletes cloud child collections before deleting the parent. That cloud cascade is resumable only at the level of repeated deletes; it is not one atomic cross-collection transaction. A future outbox design must represent delete intent and dependency progress explicitly rather than assuming local and remote cascades are equivalent.

### Identity mismatches that instrumentation must respect

- Vehicle and maintenance local primary keys are auto-increment numbers exposed to the UI as strings; Firestore IDs are document IDs.
- Custom reminder type IDs are locally generated strings, while Firestore create currently lets Firestore generate a document ID. The local and remote IDs are therefore not inherently the same.
- Inspection checklist local rows are keyed by `vehicleId`; Firestore uses a composite account-and-vehicle document ID.
- Inspection logs use caller-provided string IDs in both paths, but that does not remove the need for account-scoped ownership and stable operation identity.
- Vehicle document IDs are generated locally with `crypto.randomUUID()`; the Firestore path currently creates a new document reference independently. The local UUID is not currently a persisted remote identity contract.

Do not change existing primary keys as part of the first outbox slice. Prefer a durable account/entity/local-ID to remote-ID mapping as defined in the ADR.

## Deliberately excluded local writers

These local mutation paths exist but are not part of the current cloud-sync contract:

| Entity | Local writer | Source |
| --- | --- | --- |
| Legacy oil changes | `addOilChange`, `updateOilChange`, `deleteOilChange` | `src/services/providers/IndexedDBOilChangeProvider.ts` |
| Fuel records | `addFuelRecord`, `deleteFuelRecord` | `src/hooks/useFuelRecords.ts` |
| Parts inventory | `addPart`, `updatePart`, `adjustPartQuantity`, `deletePart` | `src/hooks/useParts.ts` |

These are not accidental omissions from the inventory. Their current local-only/legacy contract must remain unchanged until a separate product and migration decision expands sync scope. Vehicle deletion currently removes these local child rows as a local cleanup operation; that does not make them cloud-sync entities.


## Additional direct Dexie writers outside the public mutation hooks

A follow-up read of the sync and migration services found important table writes that are not ordinary user CRUD calls. They must be included in the repository-wide mutation map, but they must **not** automatically be treated as new user-intent outbox events.

| Workflow | Direct local write | Source | Outbox treatment |
| --- | --- | --- | --- |
| Claim unclaimed device data | Table.toCollection().filter(...).modify(...) updates userId across scoped and local-only tables inside one transaction | src/services/syncService.ts — claimUnclaimedLocalData | Ownership transition, not user CRUD. Keep account-safe and atomic; define interaction with pending operations. |
| Recover returning-account ownership | Same modify operation for vehicles, maintenance, custom reminder types, inspection state/logs and documents | src/services/syncService.ts — claimLegacyDataForReturningAccount | Ownership/backfill operation; do not emit ordinary create/update events for each row. |
| Clear account-local cache | Filtered Collection.delete() for all in-scope entities | src/services/syncService.ts — clearLocalData | Destructive cache replacement path. Must be blocked or reconciled when pending outbox operations exist. |
| Download cloud snapshot | add, put, and update across reminder types, vehicles, maintenance, inspection state/logs and documents inside one Dexie transaction, after clearing the account cache | src/services/syncService.ts — downloadCloudDataToLocal | Cloud-to-local materialization, not local user intent. Preserve atomicity and ensure it cannot overwrite pending local changes. |
| Legacy local migration | Seeds default reminder types with add; migrates legacy oil changes with maintenanceRecordsTable.bulkAdd | src/utils/migration.ts — migrateOilChangesToMaintenanceRecords | Historical migration/seed path. Resulting maintenance rows need explicit classification; do not silently enqueue as new user-created records. |
| Dexie schema upgrades | Uses tx.table(...).toCollection().modify(...) to assign userId: local during versions 10 and 11 | src/services/localDb.ts — database upgrade callbacks | Schema migration only; never create outbox entries. Preserve upgrade atomicity and test real IndexedDB version transitions. |

### Implications for the outbox design

- The inventory is broader than public hook APIs: sync orchestration, cache replacement, ownership claiming, historical migration, and schema upgrades also mutate the same tables.
- The outbox must distinguish **user intent** from **system materialization/maintenance**. A generic table-write interceptor would incorrectly journal cloud downloads, account-ownership backfills, default seeds, and schema migrations.
- downloadCloudDataToLocal currently clears and rebuilds the active account's local cache atomically. Before outbox rollout, define a guard/reconciliation rule for pending operations; otherwise a later sign-in or conflict choice could discard offline work.
- clearLocalData is an account-scoped destructive path. It must not delete rows with unacknowledged operations unless those operations are first durably resolved or preserved separately.
- The legacy oil-change migration writes into the in-scope maintenanceRecords table even though its source entity is explicitly out of scope. Its output classification must be decided explicitly rather than inferred from the destination table.
- These findings are source-level. No browser-level caller trace or runtime mutation instrumentation has been executed, so the overall inventory remains provisional rather than exhaustive.

## Regression coverage required before enabling the outbox

1. Each in-scope local mutation API produces exactly one durable operation with the expected account, entity type, local ID, operation type, and payload snapshot.
2. Entity mutation and outbox insertion commit or roll back together for every create/update/delete path.
3. Vehicle cascade deletion creates durable delete intent for every in-scope cloud-backed child and the parent, while preserving the existing local transaction and receipt-photo reference cleanup.
4. Account A's pending operations are invisible to and never replayed by account B.
5. Repeated writes and reconnects retain stable operation IDs and remote IDs; retries do not create duplicate remote documents.
6. No outbox operation is created for fuel, parts, legacy oil-change rows, or receipt-photo blobs in this phase.
7. A failing browser-level offline/reconnect test demonstrates the current gap before behavior changes; the fixed test must verify cloud state using the Firebase Emulator, not only the IndexedDB provider's in-memory/local view.

## Self-review / remaining evidence gaps

- This inventory is based on the provider and hook implementations listed above. It is not yet a dynamic trace of every UI caller; a repository-wide direct-table-write search and test instrumentation are still required before declaring the inventory exhaustive.
- Existing unit tests mock Dexie in the shared test setup. They cannot by themselves prove real IndexedDB transaction atomicity.
- No Firebase Emulator offline/reconnect reproduction is claimed by this document.
- The first implementation slice must stay schema-only until migration, identity mapping, and real IndexedDB transaction behavior are independently tested.


## Vehicle-specific caller and migration trace (PR #100)

**Baseline:** `main` after PRs #98 and #99. This section records a source-level trace of the Vehicle paths inspected for the first entity implementation. It does not claim runtime instrumentation or an exhaustive dynamic call trace.

### User-facing Vehicle mutation callers

The public mutation boundary today is `useVehicles()` → `getVehicleProvider(user, isOffline)` → either `FirestoreVehicleProvider` or `IndexedDBVehicleProvider`. The following UI callers were traced:

| Caller | Vehicle operation | Observed path |
| --- | --- | --- |
| `src/pages/AddVehicle.tsx` | Create | `addVehicle` |
| `src/pages/DataExport.tsx` | Bulk import creates | Repeated `addVehicle` calls; imports are sequential |
| `src/pages/EditVehicle.tsx` | Update | `updateVehicle` |
| `src/pages/VehicleDetail.tsx` | Delete | `deleteVehicle` |
| `src/pages/VehicleDetail.tsx` / `src/components/OdometerEditor.tsx` | Update | Odometer update via callback to `updateVehicle` |
| `src/pages/VehicleSettings.tsx` | Update | `updateVehicle` for reminder intervals and mileage settings |
| `src/pages/TCODashboard.tsx` | Update | `updateVehicle` for vehicle purchase/finance values |
| `src/pages/Dashboard.tsx`, `src/pages/Today.tsx` | Update-capable consumers | Both obtain `updateVehicle`; odometer editing is delegated to `OdometerEditor` where rendered |

Other inspected pages consume Vehicle data through `useVehicles` without exposing Vehicle mutation calls in the inspected component source: CalendarView, CostAnalytics, WarrantyCenter, ServiceProviders, VehicleDocuments, InspectionChecklist, MaintenanceTemplates, AddMaintenanceRecord, EditMaintenanceRecord, ManageReminderTypes, PartsInventory, and FuelTracker. `App.tsx` also uses `useVehicles` for app-level state and reads `vehiclesTable` directly only to decide initial navigation when signed out; that direct table access is a read, not a Vehicle mutation.

The hook/provider selection remains connectivity-dependent: signed-in online calls use Firestore directly; offline calls use Dexie. Thus the same UI mutation API currently has two persistence implementations. The Vehicle-specific implementation must remove this split only as part of the staged Dexie-centric rollout in the ADR, not by changing the generic hook prematurely.

### Vehicle persistence and system workflows

| Path | Current behavior | Required treatment before/with outbox |
| --- | --- | --- |
| IndexedDB create | `vehiclesTable.add` with account owner and timestamps | Replace with one transaction containing local row, identity mapping, and create intent |
| IndexedDB update | Reads row/owner, then separately calls `vehiclesTable.update` | Make owner check, row update, identity lookup and outbox insert atomic in one read-write transaction |
| IndexedDB delete | One transaction deletes Vehicle and local children across maintenance, reminder types, inspection state/logs, documents, legacy oil changes, fuel, parts, and receipt-photo references | Preserve the existing local cascade and photo reference cleanup in the same transaction; append durable remote delete dependencies for cloud-backed children and parent |
| Firestore create/update | `addDoc` / `updateDoc` directly mutate remote documents | Retire as UI mutation path after Dexie mutation + replay + reconciliation are proven |
| Firestore delete | Queries and batch-deletes cloud children (including legacy `oilChanges`) before deleting parent, with owner recheck | Preserve safe, account-scoped, resumable behavior; explicitly decide legacy cloud `oilChanges` cleanup when designing Vehicle delete dependencies |
| Initial sign-in migration | `SyncService.performInitialMigration` writes Vehicle docs with deterministic `legacy_<uid>_vehicle_<localId>` IDs using `setDoc` | Treat as historical migration, not a user mutation/outbox event; persist identity mapping during an explicit migration/backfill before replay can target these rows |
| Cloud download | `SyncService.downloadCloudDataToLocal` clears and rebuilds the account cache in a Dexie transaction; creates new local Vehicle IDs and keeps cloud→local mapping only in an in-memory Map | Persist identity mappings in the same transaction as materialization; do not clear/replace local rows while pending local operations exist |
| Ownership recovery | `claimUnclaimedLocalData` and `claimLegacyDataForReturningAccount` modify `userId` in Dexie transactions | Keep as explicit ownership/backfill workflows, not ordinary user update operations; define how mappings and pending operations are handled |
| Cache clear | `clearLocalData` deletes account-owned rows from in-scope tables | Guard against clearing rows with pending/unacknowledged operations; preserve outbox and identities unless an explicit resolution policy says otherwise |

### Data-contract gaps discovered

1. **Vehicle field mapping is incomplete in the legacy migration/download paths.** The current `Vehicle` type includes fields such as `averageWeeklyKm`, `isAverageWeeklyKmManual`, `currentOdometer`, `currentOdometerUpdatedAt`, `purchasePrice`, `purchaseDate`, `purchaseOdometer`, `estimatedResaleValue`, `monthlyLoanPayment`, and `loanTermMonths`. The inspected `performInitialMigration` Vehicle `setDoc` payload and `downloadCloudDataToLocal` Vehicle `add` payload copy only a subset. The Dexie `LocalVehicle` interface also does not currently declare the current-odometer fields. Before replay/read migration, define and test a complete supported field mapping; do not silently lose these values during migration or reconciliation.
2. **Downloaded Vehicle identity is not durable.** Cloud document IDs are held only in a temporary Map during download. A later offline update cannot reliably resolve the original cloud document without a persisted identity-map entry.
3. **Legacy cloud delete behavior needs an explicit compatibility decision.** Although legacy oil-change rows are excluded from normal account sync, the existing Firestore Vehicle delete cascade queries the `oilChanges` collection. A Vehicle delete implementation must not accidentally change that established cleanup behavior without an explicit decision.
4. **Local update ownership check is not atomic.** `IndexedDBVehicleProvider.updateVehicle` performs get/check/update as separate operations. The outbox implementation must put the ownership check and mutation in one Dexie transaction.
5. **Delete parity is not symmetric.** The Dexie cascade removes local Fuel and Parts rows (device-local entities), while the Firestore cascade deletes cloud `oilChanges`, maintenance records, reminder types, inspection states/logs and documents. Keep the sync contract explicit while preserving local cleanup semantics.

### PR #100 completion boundary and remaining proof

Source-level inspection now identifies the public Vehicle CRUD callers and the inspected system write/materialization paths above. This is stronger than the earlier provider-only inventory, but it is not a runtime trace of every possible caller. GitHub code-search returned no indexed matches for the direct-table patterns used during this audit, so absence of other writers cannot be inferred from search results alone.

Before declaring the inventory exhaustive or enabling Vehicle outbox writes:

- Complete a repository-wide local checkout/static search for all Vehicle table aliases and raw Dexie table access, including indirect aliases and dynamic `db.table(...)` calls.
- Add or run runtime instrumentation in browser tests to observe calls into Vehicle mutation APIs and direct Dexie writes during the supported Vehicle workflows.
- Trace sign-in migration choices, account switching, cloud download/cache replacement, and data export/import with pending operations present.
- Define the complete Vehicle field mapping and legacy `oilChanges` cascade compatibility.
- Add real IndexedDB tests for owner-check + update + outbox atomicity and cascade rollback before implementing production replay.

**Stop condition:** do not enable Vehicle outbox writes or switch Vehicle reads to Dexie while any supported mutation bypasses the transaction boundary, downloaded Vehicle identity is not durable, a cache-replacement path can discard pending intent, or the Vehicle field/legacy-delete contracts remain ambiguous.


## PR #101 — Vehicle source sweep and delete/data contract

A repository-tree-driven source sweep fetched and inspected all 134 non-test runtime files under `src/` with TypeScript/TSX/JavaScript/JSX extensions at the audited `main` revision. The scan looked for `localDb` imports and exported Vehicle table aliases. The Dexie schema-upgrade callbacks were also inspected for dynamic table-name writes. GitHub's code-search index returned no results for the attempted exact terms, so the source-file sweep—not the search index—is the evidence.

The sweep found these Vehicle-related local write paths:

| Location | Write behavior | Classification |
| --- | --- | --- |
| `src/services/providers/IndexedDBVehicleProvider.ts` | `addVehicle` → `vehiclesTable.add`; `updateVehicle` → `get` / owner check / `update`; `deleteVehicle` → local cascade and parent delete | User mutation boundary; create/update currently lack a shared transaction with identity/outbox; delete already has one local Dexie transaction |
| `src/services/syncService.ts` | `claimUnclaimedLocalData` and `claimLegacyDataForReturningAccount` modify ownership; `downloadCloudDataToLocal` clears and recreates Vehicle rows | Explicit ownership/backfill and remote materialization, not ordinary user edits |
| `src/services/localDb.ts` | The v11 upgrade iterates a `scopedTables` list that includes `vehicles`, then calls `tx.table(tableName).toCollection().modify(...)` to backfill `userId` | Schema migration/backfill, not user intent |
| `src/services/syncService.ts` | `performInitialMigration` writes deterministic Vehicle documents to Firestore | Legacy cloud migration, not an incremental outbox write |
| `src/App.tsx` | Reads `vehiclesTable.toArray()` for initial navigation when signed out | Read-only; not a writer |

No other runtime source file in the 134-file sweep referenced `vehiclesTable`, another Vehicle table alias, or `localDb` for Vehicle writes. Other `localDb` consumers found in the sweep write different local-only or sync-supported tables (for example Fuel, Parts, Inspection, Maintenance, and receipt-photo data). `src/utils/migration.ts` reads/writes legacy oil-change, maintenance-record, and reminder-type tables; it does not write Vehicles. This is a complete *static source-file sweep at the audited revision*, not runtime instrumentation or proof against dynamically loaded code outside the scanned source tree.

### Complete Vehicle field contract

The domain `Vehicle` and `VehicleData` contract contains the following persisted fields. The online Firestore provider spreads `VehicleData` into the document; the offline provider also spreads it into the Dexie row at runtime. However, the legacy migration and cloud-download payloads currently copy only the subset listed in the final column.

| Field | `LocalVehicle` declared? | Initial migration payload | Cloud download payload |
| --- | --- | --- | --- |
| `nickname`, `model`, `year` | Yes | Yes | Yes |
| `oilChangeIntervalKm`, `oilChangeIntervalDays` | Yes | Yes (with truthy defaults) | Yes |
| `averageWeeklyKm`, `isAverageWeeklyKmManual` | Yes | No | No |
| `currentOdometer`, `currentOdometerUpdatedAt` | **No** | No | No |
| `purchasePrice`, `purchaseDate`, `purchaseOdometer` | Yes | No | No |
| `estimatedResaleValue`, `monthlyLoanPayment`, `loanTermMonths` | Yes | No | No |
| `reminderIntervals` | Yes | Yes (reminder type IDs remapped) | Yes (reminder type IDs remapped) |
| `userId`, `createdAt`, `updatedAt` | Yes / timestamps | Yes | Yes |

Consequences:

- The incomplete `LocalVehicle` interface is a TypeScript contract defect for current-odometer fields. The offline provider's spread can still persist runtime properties, but the declared local model and downstream migration/download code do not describe or preserve them.
- Both legacy migration and cloud download can lose average-distance, odometer, and purchase/finance metadata. The field mapper must preserve optional values (including explicit `null` and `0`) and convert Firestore Timestamp values to local Dates for date fields.
- A future sync mapper must be tested in both directions against a fixture containing every supported field; checking only a nickname/model happy path is insufficient.

### Vehicle delete compatibility contract

The current remote deletion behavior is more specific than a generic parent delete:

1. Verify the Vehicle belongs to the active account.
2. Query each cloud child collection by `userId` and `vehicleId`, accepting both string and numeric representations for numeric IDs: `oilChanges`, `maintenanceRecords`, `reminderTypes`, `inspectionChecklistStates`, `inspectionLogs`, and `vehicleDocuments`.
3. Delete child documents in Firestore batches of at most 450 writes.
4. Re-read and re-check ownership immediately before deleting the parent Vehicle.

The future Vehicle delete replay must preserve this account-scoped, retry-safe behavior, including legacy cloud `oilChanges`. Legacy oil changes remain excluded from normal entity sync; that exclusion must not silently remove the established cleanup on Vehicle deletion. A single logical Vehicle-delete outbox operation can own a resumable remote cascade: on each attempt it re-queries remaining children, deletes bounded chunks, rechecks the parent owner, and is acknowledged only after the parent is absent/deleted. It must execute after earlier pending child operations for the same Vehicle so those operations cannot recreate children after the cascade. This approach avoids requiring individual identity-map entries for legacy `oilChanges` solely to preserve the existing cascade; confirm the final worker implementation against the emulator before enabling replay.

The local Dexie delete transaction has a separate preservation contract: it deletes local oil-change rows, maintenance records, vehicle-scoped custom reminder types, inspection state/logs, vehicle documents, Fuel records, Parts, and the Vehicle; it also deletes receipt-photo blobs only when no remaining maintenance/document row references them. Fuel, Parts, and blobs remain outside normal cloud sync. Preserve the local cascade atomically while not emitting remote entity operations for those local-only rows.

### Real IndexedDB test gap and required proof

The existing Vitest setup mocks the Dexie module; `IndexedDBVehicleProvider.test.ts` uses mocked tables and a mocked transaction callback. Those tests verify calls and branching but cannot demonstrate rollback or transaction scope in IndexedDB. The Playwright migration test opens a real browser IndexedDB database and proves schema upgrade/persistence, while PR #96 proves the current offline Vehicle create remains local after reconnect; neither currently proves atomic Vehicle mutation + identity + outbox behavior.

Before production replay, add browser tests against the actual Dexie database (not the Vitest Dexie mock) for:

- Create: Vehicle row, identity-map row, and outbox intent all persist after close/reopen; a forced failure after any write aborts all three.
- Update: owner lookup/check, Vehicle update, identity lookup, and outbox insert occur in one read-write transaction; another account cannot mutate the row; a forced outbox failure rolls back the Vehicle update.
- Delete: local cascade and remote-delete intent commit together; injected failure during child/photo cleanup or outbox insertion restores all local rows and leaves no partial intent; shared receipt photos survive while referenced by another record.
- Cache replacement: account-scoped identity rows are replaced consistently, and cache clear/download is blocked or explicitly resolved while pending operations exist.

Do not treat a unit test that merely asserts `transaction()` was called as rollback proof. The test must inspect actual IndexedDB state after the transaction rejects and after a database close/reopen.

**Updated stop condition:** the static runtime source sweep now accounts for Vehicle table writers at this revision. Runtime instrumentation is still outstanding; do not enable Vehicle outbox replay or switch Vehicle reads to Dexie until identity backfill, complete field mapping, pending-operation-safe cache replacement, atomic mutation tests, and the remote delete-cascade contract are implemented and verified.
