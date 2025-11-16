export interface Vehicle {
  id: string;
  userId: string;
  nickname: string;
  model?: string;
  year?: number;
  oilChangeIntervalKm?: number;
  oilChangeIntervalDays?: number;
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

export interface OilChangeReminder {
  vehicleId: string;
  nextChangeDate: Date;
  nextChangeOdometer: number;
  daysRemaining: number;
  kmRemaining: number;
}

export interface User {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  fcmToken?: string | null;
  notificationsEnabled?: boolean;
}

export interface NotificationSettings {
  enabled: boolean;
  daysBeforeReminder: number;
  kmBeforeReminder: number;
}