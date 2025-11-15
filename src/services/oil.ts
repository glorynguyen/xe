import { OilChange, OilChangeReminder } from '../types';

// Constants for oil change intervals
const DEFAULT_DAYS_INTERVAL = 180; // 6 months
const DEFAULT_KM_INTERVAL = 5000; // 5000 km

export function calculateNextOilChange(
  lastChange: OilChange,
  currentOdometer: number = 0,
  daysInterval: number = DEFAULT_DAYS_INTERVAL,
  kmInterval: number = DEFAULT_KM_INTERVAL
): OilChangeReminder {
  const lastChangeDate = new Date(lastChange.date);
  const nextChangeDate = new Date(lastChangeDate);
  nextChangeDate.setDate(nextChangeDate.getDate() + daysInterval);
  
  const nextChangeOdometer = lastChange.odometer + kmInterval;
  
  const today = new Date();
  const daysRemaining = Math.ceil(
    (nextChangeDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
  );
  
  const kmRemaining = Math.max(0, nextChangeOdometer - currentOdometer);
  
  return {
    vehicleId: lastChange.vehicleId,
    nextChangeDate,
    nextChangeOdometer,
    daysRemaining,
    kmRemaining
  };
}

export function isOilChangeDue(
  reminder: OilChangeReminder,
  currentOdometer: number = 0,
  warningDays: number = 7,
  warningKm: number = 500
): boolean {
  return (
    reminder.daysRemaining <= warningDays ||
    (currentOdometer > 0 && reminder.kmRemaining <= warningKm)
  );
}

export function formatOdometerReading(km: number): string {
  return new Intl.NumberFormat('en-US').format(km) + ' km';
}

export function formatDateShort(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(new Date(date));
}

export function getDaysUntilDue(dueDate: Date): number {
  const today = new Date();
  const due = new Date(dueDate);
  return Math.ceil((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}