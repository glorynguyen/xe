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
  | 'admin-error-reports'
  | 'admin-user-detail'
  | 'cost-analytics'
  | 'tco-dashboard'
  | 'calendar'
  | 'inspection-checklist'
  | 'maintenance-templates'
  | 'service-providers'
  | 'fuel-tracker'
  | 'parts-inventory'
  | 'vehicle-documents';

export const ADMIN_PAGES: readonly Page[] = [
  'admin-dashboard',
  'admin-feedback',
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
  currentOdometer?: number;
  currentOdometerUpdatedAt?: string | Date;
  purchasePrice?: number | null;
  purchaseDate?: string | Date | null;
  purchaseOdometer?: number | null;
  estimatedResaleValue?: number | null;
  monthlyLoanPayment?: number | null;
  loanTermMonths?: number | null;
  reminderIntervals?: { [reminderTypeId: string]: { km?: number; days?: number } };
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

export interface ReminderType {
  id: string;
  name: string;
  icon?: string;
  isCustom: boolean;
  vehicleId?: string;
  defaultIntervalKm?: number;
  defaultIntervalDays?: number;
}

export interface ReceiptPhotoRef {
  id: string;
  size: number;
  uploadedAt?: Date;
}

export interface MaintenanceRecord {
  id: string;
  vehicleId: string;
  userId: string;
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
  receiptPhotos?: ReceiptPhotoRef[];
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

export interface VehicleDocument {
  id: string;
  userId: string;
  vehicleId: string;
  type: VehicleDocumentType;
  title: string;
  provider?: string;
  policyNumber?: string;
  issueDate?: Date;
  expiryDate: Date;
  cost?: number;
  currency?: string;
  notes?: string;
  receiptPhotos?: ReceiptPhotoRef[];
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

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface UserProfile {
  fcmToken?: string | null;
  notificationsEnabled?: boolean;
  currency?: string;
  distanceUnit?: 'km' | 'mi';
  role?: UserRole;
  createdAt?: Date;
}

export interface User extends AuthUser, UserProfile {
  lastActiveAt?: Date;
  vehicleCount?: number;
  maintenanceRecordCount?: number;
}

export type ProfileStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface NotificationSettings {
  enabled: boolean;
  daysBeforeReminder: number;
  kmBeforeReminder: number;
  documentExpiryReminderDays?: number;
}
