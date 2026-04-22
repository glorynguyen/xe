import Dexie from 'dexie';

const db = new Dexie('OilReminderDB');

db.version(1).stores({
  vehicles: '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
});

// Version 2: Add maintenance records and reminder types
db.version(2).stores({
  vehicles: '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt', // Keep for backward compatibility
  maintenanceRecords: '++id, vehicleId, reminderTypeId, date, odometer, notes, createdAt',
  reminderTypes: '++id, name, isCustom, defaultIntervalKm, defaultIntervalDays',
});

// Version 3: Add cost and currency indexes to maintenance records
db.version(3).stores({
  vehicles: '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
  maintenanceRecords: '++id, vehicleId, reminderTypeId, date, odometer, cost, currency, notes, createdAt',
  reminderTypes: '++id, name, isCustom, defaultIntervalKm, defaultIntervalDays',
});

export interface LocalVehicle {
  id?: number;
  nickname: string;
  model?: string;
  year?: number;
  oilChangeIntervalKm?: number;
  oilChangeIntervalDays?: number;
  reminderIntervals?: {
    [reminderTypeId: string]: {
      km?: number;
      days?: number;
    }
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface LocalOilChange {
  id?: number;
  vehicleId: number;
  date: Date;
  odometer: number;
  notes?: string;
  createdAt: Date;
}

export interface LocalMaintenanceRecord {
  id?: number;
  vehicleId: number;
  reminderTypeId: string;
  date: Date;
  odometer: number;
  cost?: number;
  currency?: string;
  notes?: string;
  createdAt: Date;
}

export interface LocalReminderType {
  id?: string; // We use string IDs for reminder types (e.g., 'oil-change')
  name: string;
  icon?: string;
  isCustom: boolean;
  defaultIntervalKm?: number;
  defaultIntervalDays?: number;
}

export const vehiclesTable = db.table<LocalVehicle>('vehicles');
export const oilChangesTable = db.table<LocalOilChange>('oilChanges');
export const maintenanceRecordsTable = db.table<LocalMaintenanceRecord>('maintenanceRecords');
export const reminderTypesTable = db.table<LocalReminderType>('reminderTypes');

export default db;