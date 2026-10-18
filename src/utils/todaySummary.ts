import {
  MaintenanceRecord,
  NotificationSettings,
  Part,
  ReminderType,
  Vehicle,
  VehicleDocument,
  FuelRecord,
} from '../types';
import { getScheduledMaintenanceReminders } from '../services/maintenanceSchedule';
import { calculateAverageWeeklyKm, estimateCurrentOdometer } from '../services/maintenance';
import { idsMatch } from './id';
import { DOCUMENT_TYPE_META, EXPIRING_SOON_DAYS, getDaysRemaining } from './vehicleDocuments';
import { getPartStockStatus } from './parts';
import { isSnoozed, SnoozeMap } from './snoozes';

export const STALE_ODOMETER_DAYS = 14;

export type AttentionSeverity = 'overdue' | 'due-soon';

interface AttentionItemBase {
  key: string;
  severity: AttentionSeverity;
  icon: string;
  title: string;
  vehicleId?: string;
  vehicleName?: string;
  /** Lower is more urgent; used to order items within a severity group. */
  urgency: number;
}

export interface MaintenanceAttentionItem extends AttentionItemBase {
  kind: 'maintenance';
  vehicleId: string;
  reminderTypeId: string;
  daysRemaining: number;
  kmRemaining: number;
  dueByDistance: boolean;
}

export interface DocumentAttentionItem extends AttentionItemBase {
  kind: 'document';
  documentId: string;
  daysRemaining: number;
}

export interface PartAttentionItem extends AttentionItemBase {
  kind: 'part';
  partId: string;
  quantity: number;
}

export type AttentionItem = MaintenanceAttentionItem | DocumentAttentionItem | PartAttentionItem;

export interface OdometerCheckIn {
  key: string;
  vehicleId: string;
  vehicleName: string;
  estimatedOdometer: number;
  /** null when the vehicle has never had a reading recorded. */
  daysSinceReading: number | null;
}

export interface TodaySummary {
  overdue: AttentionItem[];
  dueSoon: AttentionItem[];
  odometerCheckIns: OdometerCheckIn[];
  onTrackCount: number;
  snoozedCount: number;
}

export interface TodaySummaryInput {
  vehicles: Vehicle[];
  maintenanceRecords: MaintenanceRecord[];
  reminderTypes: ReminderType[];
  documents: VehicleDocument[];
  parts: Part[];
  fuelRecords: FuelRecord[];
  preferences: Pick<NotificationSettings, 'documentExpiryReminderDays'>;
  snoozes: SnoozeMap;
  now?: Date;
}

export const maintenanceItemKey = (vehicleId: string, reminderTypeId: string) =>
  `maintenance:${vehicleId}:${reminderTypeId}`;
export const documentItemKey = (documentId: string) => `document:${documentId}`;
export const partItemKey = (partId: string) => `part:${partId}`;
export const odometerItemKey = (vehicleId: string) => `odometer:${vehicleId}`;

const DAY_MS = 86400000;

function byUrgency(items: AttentionItem[]) {
  return [...items].sort((a, b) => a.urgency - b.urgency);
}

export function buildTodaySummary({
  vehicles,
  maintenanceRecords,
  reminderTypes,
  documents,
  parts,
  fuelRecords,
  preferences,
  snoozes,
  now = new Date(),
}: TodaySummaryInput): TodaySummary {
  const vehicleName = (id?: string) =>
    id ? vehicles.find((vehicle) => idsMatch(vehicle.id, id))?.nickname : undefined;
  const items: AttentionItem[] = [];
  let onTrackCount = 0;
  let snoozedCount = 0;

  const include = (item: AttentionItem) => {
    if (isSnoozed(snoozes, item.key, now)) {
      snoozedCount += 1;
      return;
    }
    items.push(item);
  };

  getScheduledMaintenanceReminders(vehicles, maintenanceRecords, reminderTypes).forEach(
    (reminder) => {
      const dueByDistance = reminder.kmRemaining <= 0;
      const isOverdue = reminder.isOverdue || dueByDistance;

      if (!isOverdue && !reminder.isUpcoming) {
        onTrackCount += 1;
        return;
      }

      include({
        kind: 'maintenance',
        key: maintenanceItemKey(reminder.vehicle.id, reminder.reminderType.id),
        severity: isOverdue ? 'overdue' : 'due-soon',
        icon: reminder.reminderType.icon || '🔧',
        title: reminder.reminderType.name,
        vehicleId: reminder.vehicle.id,
        vehicleName: reminder.vehicle.nickname,
        reminderTypeId: reminder.reminderType.id,
        daysRemaining: reminder.daysRemaining,
        kmRemaining: reminder.kmRemaining,
        dueByDistance,
        urgency: dueByDistance ? Math.min(reminder.daysRemaining, 0) : reminder.daysRemaining,
      });
    },
  );

  const documentWindow = preferences.documentExpiryReminderDays ?? EXPIRING_SOON_DAYS;
  documents.forEach((document) => {
    const daysRemaining = getDaysRemaining(document, now);
    if (daysRemaining > documentWindow) return;

    include({
      kind: 'document',
      key: documentItemKey(document.id),
      severity: daysRemaining < 0 ? 'overdue' : 'due-soon',
      icon: DOCUMENT_TYPE_META[document.type]?.icon ?? '📁',
      title: document.title,
      vehicleId: document.vehicleId,
      vehicleName: vehicleName(document.vehicleId),
      documentId: document.id,
      daysRemaining,
      urgency: daysRemaining,
    });
  });

  parts.forEach((part) => {
    // Only parts with a restock threshold are actionable; a zero count alone is not.
    if (part.minQuantity === undefined || getPartStockStatus(part) === 'stocked') return;

    include({
      kind: 'part',
      key: partItemKey(part.id),
      severity: 'due-soon',
      icon: '🧩',
      title: part.name,
      vehicleId: part.vehicleId,
      vehicleName: vehicleName(part.vehicleId),
      partId: part.id,
      quantity: part.quantity,
      // Stock is less time-critical than dated items, so list it after them.
      urgency: Number.MAX_SAFE_INTEGER - (part.minQuantity - part.quantity),
    });
  });

  const odometerCheckIns: OdometerCheckIn[] = [];
  vehicles.forEach((vehicle) => {
    const key = odometerItemKey(vehicle.id);
    const records = maintenanceRecords.filter((record) => idsMatch(record.vehicleId, vehicle.id));
    const readingTimes = [
      vehicle.currentOdometerUpdatedAt,
      ...records.map((record) => record.date),
      ...fuelRecords
        .filter((record) => idsMatch(record.vehicleId, vehicle.id))
        .map((record) => record.date),
    ]
      .filter((value): value is string | Date => Boolean(value))
      .map((value) => new Date(value).getTime())
      .filter(Number.isFinite);

    const lastReading = readingTimes.length > 0 ? Math.max(...readingTimes) : null;
    const daysSinceReading =
      lastReading === null ? null : Math.floor((now.getTime() - lastReading) / DAY_MS);

    if (daysSinceReading !== null && daysSinceReading < STALE_ODOMETER_DAYS) return;
    if (isSnoozed(snoozes, key, now)) return;

    const effectiveVehicle = {
      ...vehicle,
      averageWeeklyKm: vehicle.isAverageWeeklyKmManual
        ? vehicle.averageWeeklyKm
        : calculateAverageWeeklyKm(records),
    };

    odometerCheckIns.push({
      key,
      vehicleId: vehicle.id,
      vehicleName: vehicle.nickname,
      estimatedOdometer: estimateCurrentOdometer(effectiveVehicle, records),
      daysSinceReading,
    });
  });

  return {
    overdue: byUrgency(items.filter((item) => item.severity === 'overdue')),
    dueSoon: byUrgency(items.filter((item) => item.severity === 'due-soon')),
    odometerCheckIns,
    onTrackCount,
    snoozedCount,
  };
}
