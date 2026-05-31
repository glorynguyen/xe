import { MaintenanceRecord } from '../types';

export type WarrantyStatus = 'none' | 'active' | 'expired';

export function getWarrantyStatus(
  record: Pick<MaintenanceRecord, 'warrantyUntilDate' | 'warrantyUntilOdometer' | 'odometer'>,
  referenceOdometer = record.odometer,
  now = new Date(),
): WarrantyStatus {
  if (!record.warrantyUntilDate && !record.warrantyUntilOdometer) {
    return 'none';
  }

  const dateActive =
    !record.warrantyUntilDate || endOfDay(record.warrantyUntilDate).getTime() >= now.getTime();
  const odometerActive =
    !record.warrantyUntilOdometer || record.warrantyUntilOdometer >= referenceOdometer;

  return dateActive && odometerActive ? 'active' : 'expired';
}

function endOfDay(value: Date) {
  const date = new Date(value);
  date.setHours(23, 59, 59, 999);
  return date;
}
