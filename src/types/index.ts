export interface Vehicle {
  id: string;
  userId: string;
  nickname: string;
  model?: string;
  year?: number;
  oilChangeIntervalKm?: number;
  oilChangeIntervalDays?: number;
  averageWeeklyKm?: number;
  // New: Custom intervals per reminder type
  reminderIntervals?: {
    [reminderTypeId: string]: {
      km?: number;
      days?: number;
    }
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
  name: string;           // e.g., "Oil Change", "Tire Replacement", "Brake Pads"
  icon?: string;          // emoji or icon identifier
  isCustom: boolean;      // true for user-created types
  defaultIntervalKm?: number;
  defaultIntervalDays?: number;
}

// Replace OilChange with generic MaintenanceRecord
export interface MaintenanceRecord {
  id: string;
  vehicleId: string;
  userId: string;
  reminderTypeId: string;  // links to ReminderType
  date: Date;
  odometer: number;
  cost?: number;           // New: Optional service cost
  currency?: string;       // New: Currency code (e.g., "USD")
  notes?: string;
  createdAt: Date;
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
}

export interface User {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  fcmToken?: string | null;
  notificationsEnabled?: boolean;
  currency?: string; // ISO 4217 currency code, default 'USD'
}

export interface NotificationSettings {
  enabled: boolean;
  daysBeforeReminder: number;
  kmBeforeReminder: number;
}