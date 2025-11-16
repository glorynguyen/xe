import Dexie from 'dexie';

const db = new Dexie('OilReminderDB');

db.version(1).stores({
  vehicles: '++id, nickname, model, year, oilChangeIntervalKm, oilChangeIntervalDays, createdAt, updatedAt',
  oilChanges: '++id, vehicleId, date, odometer, notes, createdAt',
});

export interface LocalVehicle {
  id?: number;
  nickname: string;
  model?: string;
  year?: number;
  oilChangeIntervalKm?: number;
  oilChangeIntervalDays?: number;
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

export const vehiclesTable = db.table<LocalVehicle>('vehicles');
export const oilChangesTable = db.table<LocalOilChange>('oilChanges');

export default db;