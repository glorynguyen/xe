import Dexie from 'dexie';

const db = new Dexie('OilReminderDB');

db.version(1).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
});

// Version 2: Add maintenance records and reminder types
db.version(2).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt', // Keep for backward compatibility
  maintenanceRecords: '++id, vehicleId, reminderTypeId, date, odometer, notes, createdAt',
  reminderTypes: '++id, name, isCustom, defaultIntervalKm, defaultIntervalDays',
});

// Version 3: Add cost and currency indexes to maintenance records
db.version(3).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, name, isCustom, defaultIntervalKm, defaultIntervalDays',
});

// Version 4: Add receiptPhotos blob store. Receipt photo refs (id+size) live on the
// maintenance record itself; the actual blob lives in this store keyed by uuid.
db.version(4).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, name, isCustom, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
});

// Version 5: Add vehicleId to reminderTypes for per-vehicle custom types
db.version(5).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
});

// Version 6: Persist inspection checklist progress and inspection logs in the
// local database fallback instead of localStorage.
db.version(6).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
  inspectionChecklistStates: 'vehicleId, updatedAt',
  inspectionLogs: 'id, vehicleId, date',
});

// Version 7: Track fuel fill-ups locally for fuel economy and spend analysis.
db.version(7).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
  inspectionChecklistStates: 'vehicleId, updatedAt',
  inspectionLogs: 'id, vehicleId, date',
  fuelRecords: 'id, vehicleId, date, odometer, createdAt',
});

// Version 8: Track spare parts and consumables inventory locally.
db.version(8).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
  inspectionChecklistStates: 'vehicleId, updatedAt',
  inspectionLogs: 'id, vehicleId, date',
  fuelRecords: 'id, vehicleId, date, odometer, createdAt',
  parts: 'id, vehicleId, name, partNumber, quantity, updatedAt',
});

// Version 9: Track vehicle compliance/financial documents (insurance,
// registration, inspection/MOT, emissions, road tax, license) with expiry dates.
db.version(9).stores({
  vehicles:
    '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
  inspectionChecklistStates: 'vehicleId, updatedAt',
  inspectionLogs: 'id, vehicleId, date',
  fuelRecords: 'id, vehicleId, date, odometer, createdAt',
  parts: 'id, vehicleId, name, partNumber, quantity, updatedAt',
  vehicleDocuments: 'id, vehicleId, type, expiryDate, updatedAt',
});

// Version 10: Index account ownership on locally persisted fuel and parts records.
db.version(10)
  .stores({
    vehicles:
      '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
    oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
    maintenanceRecords:
      '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
    reminderTypes: '++id, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
    receiptPhotos: 'id, size, createdAt',
    inspectionChecklistStates: 'vehicleId, updatedAt',
    inspectionLogs: 'id, vehicleId, date',
    fuelRecords: 'id, userId, vehicleId, date, odometer, createdAt',
    parts: 'id, userId, vehicleId, name, partNumber, quantity, updatedAt',
    vehicleDocuments: 'id, vehicleId, type, expiryDate, updatedAt',
  })
  .upgrade(async (tx) => {
    // Preserve pre-account-scoping data as local-only rather than exposing it to
    // whichever account happens to sign in next.
    await tx
      .table('fuelRecords')
      .toCollection()
      .modify((record: { userId?: string }) => {
        if (!record.userId) record.userId = 'local';
      });
    await tx
      .table('parts')
      .toCollection()
      .modify((part: { userId?: string }) => {
        if (!part.userId) part.userId = 'local';
      });
  });

// Version 11: Scope every local entity to an account. Legacy rows remain device-local
// until the owner explicitly chooses to migrate them.
db.version(11)
  .stores({
    vehicles:
      '++id, userId, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
    oilChanges: '++id, userId, vehicleId, date, odometer, notes, createdAt',
    maintenanceRecords:
      '++id, userId, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
    reminderTypes:
      '++id, userId, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
    receiptPhotos: 'id, size, createdAt',
    inspectionChecklistStates: 'vehicleId, userId, updatedAt',
    inspectionLogs: 'id, userId, vehicleId, date',
    fuelRecords: 'id, userId, vehicleId, date, odometer, createdAt',
    parts: 'id, userId, vehicleId, name, partNumber, quantity, updatedAt',
    vehicleDocuments: 'id, userId, vehicleId, type, expiryDate, updatedAt',
  })
  .upgrade(async (tx) => {
    const scopedTables = [
      'vehicles',
      'oilChanges',
      'maintenanceRecords',
      'reminderTypes',
      'inspectionChecklistStates',
      'inspectionLogs',
      'fuelRecords',
      'parts',
      'vehicleDocuments',
    ];
    for (const tableName of scopedTables) {
      await tx
        .table(tableName)
        .toCollection()
        .modify((record: { userId?: string }) => {
          if (!record.userId) record.userId = 'local';
        });
    }
  });

// Version 12: Add durable identity and mutation-intent storage. This migration is
// intentionally schema-only: existing entity rows are neither rewritten nor copied.
db.version(12).stores({
  vehicles:
    '++id, userId, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, userId, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, userId, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, userId, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
  inspectionChecklistStates: 'vehicleId, userId, updatedAt',
  inspectionLogs: 'id, userId, vehicleId, date',
  fuelRecords: 'id, userId, vehicleId, date, odometer, createdAt',
  parts: 'id, userId, vehicleId, name, partNumber, quantity, updatedAt',
  vehicleDocuments: 'id, userId, vehicleId, type, expiryDate, updatedAt',
  syncIdentityMap:
    '++id, &[userId+entityType+localId], &[userId+entityType+remoteId], userId, entityType, localId, remoteId, createdAt, updatedAt',
  syncOutbox:
    '++sequence, &operationId, userId, entityType, localId, remoteId, operationType, status, createdAt, nextAttemptAt, [userId+status+createdAt], [userId+entityType+localId+sequence]',
});

// Version 13: Add durable outbox claim metadata. This is schema-only: existing
// operations (including legacy inFlight rows) are preserved without rewriting.
db.version(13).stores({
  vehicles:
    '++id, userId, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, userId, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, userId, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, userId, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
  inspectionChecklistStates: 'vehicleId, userId, updatedAt',
  inspectionLogs: 'id, userId, vehicleId, date',
  fuelRecords: 'id, userId, vehicleId, date, odometer, createdAt',
  parts: 'id, userId, vehicleId, name, partNumber, quantity, updatedAt',
  vehicleDocuments: 'id, userId, vehicleId, type, expiryDate, updatedAt',
  syncIdentityMap:
    '++id, &[userId+entityType+localId], &[userId+entityType+remoteId], userId, entityType, localId, remoteId, createdAt, updatedAt',
  syncOutbox:
    '++sequence, &operationId, userId, entityType, localId, remoteId, operationType, status, createdAt, nextAttemptAt, [userId+status+createdAt], [userId+entityType+localId+sequence], [userId+status+leaseExpiresAt]',
});

 
// Version 14: Persist receipt-photo upload/delete work separately from entity outbox
// payloads. Binary data remains in receiptPhotos; jobs contain only owner and photo IDs.
db.version(14).stores({
  vehicles:
    '++id, userId, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, userId, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, userId, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, userId, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
  inspectionChecklistStates: 'vehicleId, userId, updatedAt',
  inspectionLogs: 'id, userId, vehicleId, date',
  fuelRecords: 'id, userId, vehicleId, date, odometer, createdAt',
  parts: 'id, userId, vehicleId, name, partNumber, quantity, updatedAt',
  vehicleDocuments: 'id, userId, vehicleId, type, expiryDate, updatedAt',
  syncIdentityMap:
    '++id, &[userId+entityType+localId], &[userId+entityType+remoteId], userId, entityType, localId, remoteId, createdAt, updatedAt',
  syncOutbox:
    '++sequence, &operationId, userId, entityType, localId, remoteId, operationType, status, createdAt, nextAttemptAt, [userId+status+createdAt], [userId+entityType+localId+sequence], [userId+status+leaseExpiresAt]',
  receiptPhotoJobs:
    '++id, &jobId, userId, photoId, action, status, createdAt, nextAttemptAt, [userId+status+createdAt], [userId+photoId+action]',
});

// Version 15: Add an account/status index so lease arbitration can find every
// inFlight row (including legacy rows missing optional timestamps) without a full-account scan.
db.version(15).stores({
  vehicles:
    '++id, userId, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, userId, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords:
    '++id, userId, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, userId, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
  receiptPhotos: 'id, size, createdAt',
  inspectionChecklistStates: 'vehicleId, userId, updatedAt',
  inspectionLogs: 'id, userId, vehicleId, date',
  fuelRecords: 'id, userId, vehicleId, date, odometer, createdAt',
  parts: 'id, userId, vehicleId, name, partNumber, quantity, updatedAt',
  vehicleDocuments: 'id, userId, vehicleId, type, expiryDate, updatedAt',
  syncIdentityMap:
    '++id, &[userId+entityType+localId], &[userId+entityType+remoteId], userId, entityType, localId, remoteId, createdAt, updatedAt',
  syncOutbox:
    '++sequence, &operationId, userId, entityType, localId, remoteId, operationType, status, createdAt, nextAttemptAt, [userId+status], [userId+status+createdAt], [userId+entityType+localId+sequence], [userId+status+leaseExpiresAt]',
  receiptPhotoJobs:
    '++id, &jobId, userId, photoId, action, status, createdAt, nextAttemptAt, [userId+status+createdAt], [userId+photoId+action]',
});

// Version 16: Normalize legacy child rows that still reference a Firestore Vehicle
// document ID to the corresponding local Dexie key. This is a one-time, account-scoped
// data repair; current writes continue to resolve both identities explicitly.
db.version(16)
  .stores({
    vehicles:
      '++id, userId, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
    oilChanges: '++id, userId, vehicleId, date, odometer, notes, createdAt',
    maintenanceRecords:
      '++id, userId, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
    reminderTypes: '++id, userId, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
    receiptPhotos: 'id, size, createdAt',
    inspectionChecklistStates: 'vehicleId, userId, updatedAt',
    inspectionLogs: 'id, userId, vehicleId, date',
    fuelRecords: 'id, userId, vehicleId, date, odometer, createdAt',
    parts: 'id, userId, vehicleId, name, partNumber, quantity, updatedAt',
    vehicleDocuments: 'id, userId, vehicleId, type, expiryDate, updatedAt',
    syncIdentityMap:
      '++id, &[userId+entityType+localId], &[userId+entityType+remoteId], userId, entityType, localId, remoteId, createdAt, updatedAt',
    syncOutbox:
      '++sequence, &operationId, userId, entityType, localId, remoteId, operationType, status, createdAt, nextAttemptAt, [userId+status], [userId+status+createdAt], [userId+entityType+localId+sequence], [userId+status+leaseExpiresAt]',
    receiptPhotoJobs:
      '++id, &jobId, userId, photoId, action, status, createdAt, nextAttemptAt, [userId+status+createdAt], [userId+photoId+action]',
  })
  .upgrade(async (tx) => {
    const vehicleIdentities = await tx
      .table('syncIdentityMap')
      .where('entityType')
      .equals('vehicle')
      .toArray();
    const remoteToLocal = new Map<string, number>();
    for (const identity of vehicleIdentities) {
      const localId = Number(identity.localId);
      if (Number.isSafeInteger(localId) && localId > 0 && identity.remoteId) {
        remoteToLocal.set(String(identity.remoteId), localId);
      }
    }
    if (remoteToLocal.size === 0) return;

    const normalizeChildTable = async (tableName: string, asNumber: boolean) => {
      await tx.table(tableName).toCollection().modify((record: { vehicleId?: string | number }) => {
        if (record.vehicleId === undefined || record.vehicleId === null) return;
        const localId = remoteToLocal.get(String(record.vehicleId));
        if (localId !== undefined) record.vehicleId = asNumber ? localId : String(localId);
      });
    };
    // Preserve each table's established vehicleId type: legacy relational
    // tables use numeric Dexie IDs; auxiliary tables use string IDs.
    for (const tableName of ['oilChanges', 'maintenanceRecords', 'reminderTypes']) {
      await normalizeChildTable(tableName, true);
    }
    for (const tableName of ['inspectionLogs', 'fuelRecords', 'parts', 'vehicleDocuments']) {
      await normalizeChildTable(tableName, false);
    }

    // inspectionChecklistStates uses vehicleId as its primary key, so move
    // matching rows explicitly instead of mutating a primary key in place.
    const checklistStates = await tx.table('inspectionChecklistStates').toArray();
    for (const state of checklistStates) {
      const localId = remoteToLocal.get(String(state.vehicleId));
      if (localId === undefined) continue;
      await tx.table('inspectionChecklistStates').delete(state.vehicleId);
      await tx.table('inspectionChecklistStates').put({ ...state, vehicleId: String(localId) });
    }
  });

export interface LocalVehicle {
  userId?: string;
  id?: number;
  nickname: string;
  model?: string;
  year?: number;
  oilChangeIntervalKm?: number;
  oilChangeIntervalDays?: number;
  averageWeeklyKm?: number;
  isAverageWeeklyKmManual?: boolean;
  currentOdometer?: number | null;
  currentOdometerUpdatedAt?: string | Date | null;
  purchasePrice?: number | null;
  purchaseDate?: string | Date | null;
  purchaseOdometer?: number | null;
  estimatedResaleValue?: number | null;
  monthlyLoanPayment?: number | null;
  loanTermMonths?: number | null;
  syncRevision?: number;
  /** Remote deletion tombstone; retained locally so offline reads can hide it. */
  lifecycle?: 'active' | 'deleting';
  reminderIntervals?: {
    [reminderTypeId: string]: {
      km?: number;
      days?: number;
    };
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface LocalOilChange {
  userId?: string;
  id?: number;
  vehicleId: number;
  date: Date;
  odometer: number;
  notes?: string;
  syncRevision?: number;
  createdAt: Date;
}

export interface LocalMaintenanceRecord {
  userId?: string;
  id?: number;
  vehicleId: number;
  reminderTypeId: string;
  date: Date;
  odometer: number;
  cost?: number;
  currency?: string;
  serviceProviderName?: string;
  serviceProviderPhone?: string;
  serviceProviderAddress?: string;
  warrantyUntilDate?: Date;
  warrantyUntilOdometer?: number;
  notes?: string;
  receiptPhotos?: { id: string; size: number; uploadedAt?: Date }[];
  /** Last locally reserved remote revision; new authenticated records start at revision 1. */
  syncRevision?: number;
  createdAt: Date;
}


export type ReceiptPhotoJobAction = 'upload' | 'delete';
export type ReceiptPhotoJobStatus = 'pending' | 'inFlight' | 'blocked' | 'completed';

/** Durable receipt-photo work item; intentionally stores no binary payload. */
export interface LocalReceiptPhotoJob {
  id?: number;
  jobId: string;
  userId: string;
  photoId: string;
  action: ReceiptPhotoJobAction;
  status: ReceiptPhotoJobStatus;
  attemptCount: number;
  createdAt: Date;
  nextAttemptAt?: Date;
  claimToken?: string;
  leaseExpiresAt?: Date;
  completedAt?: Date;
  lastError?: string;
}

export interface LocalReceiptPhoto {
  id: string;
  blob: Blob;
  size: number;
  createdAt: Date;
}

export interface LocalReminderType {
  userId?: string;
  id?: string; // We use string IDs for reminder types (e.g., 'oil-change')
  name: string;
  icon?: string;
  isCustom: boolean;
  vehicleId?: number | string;
  defaultIntervalKm?: number;
  defaultIntervalDays?: number;
}

export interface LocalInspectionChecklistState {
  userId?: string;
  vehicleId: string;
  checkedItems: Record<string, boolean>;
  updatedAt: Date;
}

export interface LocalInspectionLog {
  userId?: string;
  id: string;
  vehicleId: string;
  vehicleName: string;
  date: Date;
  itemCount: number;
  totalItems: number;
}

export interface LocalFuelRecord {
  id: string;
  vehicleId: string;
  userId?: string;
  date: Date;
  odometer: number;
  liters: number;
  totalCost?: number;
  fullTank: boolean;
  notes?: string;
  createdAt: Date;
}

export interface LocalPart {
  id: string;
  userId?: string;
  vehicleId?: string;
  name: string;
  partNumber?: string;
  quantity: number;
  minQuantity?: number;
  purchaseDate?: Date;
  cost?: number;
  notes?: string;
  syncRevision?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface LocalVehicleDocument {
  id: string;
  userId?: string;
  vehicleId: string;
  type: string;
  title: string;
  provider?: string;
  policyNumber?: string;
  issueDate?: Date;
  expiryDate: Date;
  cost?: number;
  currency?: string;
  notes?: string;
  receiptPhotos?: { id: string; size: number; uploadedAt?: Date }[];
  createdAt: Date;
  updatedAt: Date;
}

export type SyncEntityType =
  | 'vehicle'
  | 'maintenanceRecord'
  | 'reminderType'
  | 'inspectionChecklistState'
  | 'inspectionLog'
  | 'vehicleDocument'
  | 'fuelRecord'
  | 'part'
  | 'oilChange';

export type SyncOperationType = 'create' | 'update' | 'delete';
export type SyncOperationStatus = 'pending' | 'inFlight' | 'blocked' | 'acknowledged' | 'superseded';

/** Durable association between an account-owned local row and its cloud document. */
export interface SyncIdentityMapEntry {
  id?: number;
  userId: string;
  entityType: SyncEntityType;
  /** Local primary key serialized as a string to support numeric and string IDs. */
  localId: string;
  remoteId: string;
  /** Highest cloud revision observed by the local snapshot materializer. */
  remoteRevision?: number;
  /** Durable tombstone marker prevents an older snapshot from resurrecting a deleted row. */
  remoteDeleted?: boolean;
  /** Distinguishes an authoritative remote tombstone from a possibly stale complete-snapshot absence. */
  remoteDeletedSource?: 'remote-tombstone' | 'snapshot-absence';
  /** Identifies whether the durable cloud mapping was first materialized from the canonical or legacy checklist document. */
  remoteSource?: 'canonical' | 'legacy';
  createdAt: Date;
  updatedAt: Date;
}

/** Immutable mutation intent plus mutable delivery metadata; payloads must not contain blobs. */
export interface SyncOutboxEntry {
  sequence?: number;
  operationId: string;
  userId: string;
  entityType: SyncEntityType;
  localId: string;
  remoteId: string;
  operationType: SyncOperationType;
  payload: Record<string, unknown> | null;
  baseRevision?: number;
  dependsOnOperationIds?: string[];
  createdAt: Date;
  status: SyncOperationStatus;
  attemptCount: number;
  nextAttemptAt?: Date;
  lastAttemptAt?: Date;
  /** Opaque fencing token for the current delivery claim. */
  claimToken?: string;
  /** Time the current delivery claim was acquired. */
  claimedAt?: Date;
  /** Claim expiry; a worker may reclaim only after this timestamp has passed. */
  leaseExpiresAt?: Date;
  acknowledgedAt?: Date;
  acknowledgedRevision?: number;
  lastError?: string;
  blockedReason?: string;
  /** New operation created when this blocked intent is explicitly rebased. */
  supersededByOperationId?: string;
  /** Explicit terminal resolution chosen for a blocked operation. */
  resolution?: 'discard' | 'rebase';
  resolvedAt?: Date;
}

// Version 17: Vehicle Document identity watermarks now store server revisions,
// not client timestamps. Reset legacy epoch-millisecond watermarks so the next
// complete server snapshot can establish the canonical revision.
db.version(17)
  .stores({
    vehicles:
      '++id, userId, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
    oilChanges: '++id, userId, vehicleId, date, odometer, notes, createdAt',
    maintenanceRecords:
      '++id, userId, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
    reminderTypes: '++id, userId, name, isCustom, vehicleId, defaultIntervalKm, defaultIntervalDays',
    receiptPhotos: 'id, size, createdAt',
    inspectionChecklistStates: 'vehicleId, userId, updatedAt',
    inspectionLogs: 'id, userId, vehicleId, date',
    fuelRecords: 'id, userId, vehicleId, date, odometer, createdAt',
    parts: 'id, userId, vehicleId, name, partNumber, quantity, updatedAt',
    vehicleDocuments: 'id, userId, vehicleId, type, expiryDate, updatedAt',
    syncIdentityMap:
      '++id, &[userId+entityType+localId], &[userId+entityType+remoteId], userId, entityType, localId, remoteId, createdAt, updatedAt',
    syncOutbox:
      '++sequence, &operationId, userId, entityType, localId, remoteId, operationType, status, createdAt, nextAttemptAt, [userId+status], [userId+status+createdAt], [userId+entityType+localId+sequence], [userId+status+leaseExpiresAt]',
    receiptPhotoJobs:
      '++id, &jobId, userId, photoId, action, status, createdAt, nextAttemptAt, [userId+status+createdAt], [userId+photoId+action]',
  })
  .upgrade(async (tx) => {
    await tx.table('syncIdentityMap')
      .where('entityType')
      .equals('vehicleDocument')
      .modify((identity) => {
        if (
          typeof identity.remoteRevision === 'number' &&
          identity.remoteRevision >= 1_000_000_000_000
        ) {
          identity.remoteRevision = 0;
        }
      });
  });

export const vehiclesTable = db.table<LocalVehicle>('vehicles');
export const oilChangesTable = db.table<LocalOilChange>('oilChanges');
export const maintenanceRecordsTable = db.table<LocalMaintenanceRecord>('maintenanceRecords');
export const reminderTypesTable = db.table<LocalReminderType>('reminderTypes');
export const receiptPhotosTable = db.table<LocalReceiptPhoto>('receiptPhotos');
export const receiptPhotoJobsTable = db.table<LocalReceiptPhotoJob>('receiptPhotoJobs');
export const inspectionChecklistStatesTable = db.table<LocalInspectionChecklistState>(
  'inspectionChecklistStates',
);
export const inspectionLogsTable = db.table<LocalInspectionLog>('inspectionLogs');
export const fuelRecordsTable = db.table<LocalFuelRecord>('fuelRecords');
export const partsTable = db.table<LocalPart>('parts');
export const vehicleDocumentsTable = db.table<LocalVehicleDocument>('vehicleDocuments');

export default db;

export const syncIdentityMapTable = db.table<SyncIdentityMapEntry>('syncIdentityMap');
export const syncOutboxTable = db.table<SyncOutboxEntry>('syncOutbox');