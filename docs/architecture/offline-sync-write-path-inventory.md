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
