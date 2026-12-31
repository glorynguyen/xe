export type SerialId = string | number;

export type UserRole = 'admin' | 'user';

export type Page =
  | 'landing'
  | 'today'
  | 'dashboard'
  | 'vehicle-detail'
  | 'add-vehicle'
  | 'add-oil-change'
  | 'add-maintenance-record'
  | 'view-maintenance-record'
  | 'edit-vehicle'
  | 'edit-oil-change'
  | 'vehicle-settings'
  | 'notification-settings'
  | 'about'
  | 'data-export'
  | 'manage-reminder-types'
  | 'admin-dashboard'
  | 'admin-feedback'
  | 'admin-email-history'
  | 'admin-error-reports'
  | 'admin-user-detail'
  | 'cost-analytics'
  | 'tco-dashboard'
  | 'calendar'
  | 'inspection-checklist'
  | 'maintenance-templates'
  | 'warranty-center'
  | 'service-providers'
  | 'fuel-tracker'
  | 'parts-inventory'
  | 'vehicle-documents'
  | 'vehicle-conflicts';

export const ADMIN_PAGES: readonly Page[] = [
  'admin-dashboard',
  'admin-feedback',
  'admin-email-history',
  'admin-error-reports',
  'admin-user-detail',
] as const;

export interface Feedback {
  id: string;
  userId: string;
  title: string;
  description: string;
  email: string | null;
  timestamp?: Date;
}

export interface Vehicle {
  id: string;
  userId: string;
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
  /** Monotonic Firestore revision used for optimistic concurrency and deletion fencing. */
  revision?: number;
  /** Remote lifecycle; deleting Vehicles are retained as tombstones and hidden from normal reads. */
  lifecycle?: 'active' | 'deleting';
  deleteOperationId?: string;
  deleteRequestedAt?: Date | string;
  // New: Custom intervals per reminder type
  reminderIntervals?: {
    [reminderTypeId: string]: {
      km?: number;
      days?: number;
    };
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface OilChange {
  id: string;
  vehicleId: string;
  userId: string;
  date: Date;
  odometer: number;
  notes?: string;
  createdAt: Date;
}

// New: Maintenance reminder type (preset + custom)
export interface ReminderType {
  id: string;
  name: string; // e.g., "Oil Change", "Tire Replacement", "Brake Pads"
  icon?: string; // emoji or icon identifier
  isCustom: boolean; // true for user-created types
  vehicleId?: string; // New: null for global types, or specific vehicleId
  defaultIntervalKm?: number;
  defaultIntervalDays?: number;
}

// Reference to a receipt photo attached to a maintenance record.
// Photos are stored as compressed webp blobs in IndexedDB (always) and
// optionally mirrored to Firebase Storage when the user is signed in.
export interface ReceiptPhotoRef {
  id: string; // uuid; used as key in IndexedDB and Storage path
  size: number; // bytes (after compression)
  uploadedAt?: Date; // present iff successfully uploaded to Firebase Storage
}

// Replace OilChange with generic MaintenanceRecord
export interface MaintenanceRecord {
  id: string;
  vehicleId: string;
  userId: string;
  reminderTypeId: string; // links to ReminderType
  date: Date;
  odometer: number;
  cost?: number; // New: Optional service cost
  currency?: string; // New: Currency code (e.g., "USD")
  serviceProviderName?: string;
  serviceProviderPhone?: string;
  serviceProviderAddress?: string;
  warrantyUntilDate?: Date;
  warrantyUntilOdometer?: number;
  notes?: string;
  receiptPhotos?: ReceiptPhotoRef[];
  /** Monotonic remote revision used by offline outbox optimistic concurrency. */
  revision?: number;
  createdAt: Date;
}

export interface FuelRecord {
  id: string;
  vehicleId: string;
  userId: string;
  date: Date;
  odometer: number;
  liters: number;
  totalCost?: number;
  fullTank: boolean;
  notes?: string;
  createdAt: Date;
}

export interface Part {
  id: string;
  userId: string;
  vehicleId?: string;
  name: string;
  partNumber?: string;
  quantity: number;
  minQuantity?: number;
  purchaseDate?: Date;
  cost?: number;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type VehicleDocumentType =
  | 'insurance'
  | 'registration'
  | 'inspection'
  | 'emission'
  | 'road-tax'
  | 'license'
  | 'other';

// A compliance / financial document tied to a vehicle (insurance, registration,
// inspection/MOT, emissions, road tax, driver license, etc.) with an expiry date
// we track for renewal reminders. Stored locally in IndexedDB (offline-first).
export interface VehicleDocument {
  id: string;
  userId: string;
  vehicleId: string;
  type: VehicleDocumentType;
  title: string; // e.g. "Comprehensive Insurance"
  provider?: string; // issuer / insurer
  policyNumber?: string;
  issueDate?: Date;
  expiryDate: Date; // the deadline we track
  cost?: number;
  currency?: string;
  notes?: string;
  receiptPhotos?: ReceiptPhotoRef[]; // reuse existing photo storage for scans
  createdAt: Date;
  updatedAt: Date;
}

export interface InspectionChecklistState {
  id: string;
  userId: string;
  vehicleId: string;
  checkedItems: Record<string, boolean>;
  updatedAt: Date;
}

export interface InspectionLog {
  id: string;
  userId: string;
  vehicleId: string;
  vehicleName: string;
  date: Date;
  itemCount: number;
  totalItems: number;
}

export interface OilChangeReminder {
  vehicleId: string;
  nextChangeDate: Date;
  nextChangeOdometer: number;
  daysRemaining: number;
  kmRemaining: number;
}

// Generic reminder (replaces OilChangeReminder)
export interface MaintenanceReminder {
  vehicleId: string;
  reminderTypeId: string;
  reminderTypeName: string;
  nextChangeDate: Date;
  nextChangeOdometer: number;
  daysRemaining: number;
  kmRemaining: number;
  estimatedDaysBasedOnDriving?: number;
  estimatedNextMaintenanceDate?: Date;
}

/**
 * Firebase Auth identity of the signed-in user, as exposed by AuthContext.
 * Deliberately excludes `users/{uid}` document fields: read those from `UserProfile`.
 */
export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

/** The signed-in user's own `users/{uid}` document, as exposed by AuthContext. */
export interface UserProfile {
  fcmToken?: string | null;
  notificationsEnabled?: boolean;
  currency?: string; // ISO 4217 currency code, default 'USD'
  distanceUnit?: 'km' | 'mi';
  role?: UserRole;
  createdAt?: Date;
}

/** A full user record (identity + profile + aggregates), as loaded by the admin views. */
export interface User extends AuthUser, UserProfile {
  lastActiveAt?: Date;
  vehicleCount?: number;
  maintenanceRecordCount?: number;
}

/**
 * - `idle`: no signed-in user.
 * - `loading`: waiting for an authoritative copy of the profile (server, or a cached document).
 * - `ready`: `profile` reflects the stored document (or defaults for a confirmed new user).
 * - `error`: the profile listener failed (e.g. permission-denied) and will not retry.
 */
export type ProfileStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface NotificationSettings {
  enabled: boolean;
  daysBeforeReminder: number;
  kmBeforeReminder: number;
  documentExpiryReminderDays?: number;
}
