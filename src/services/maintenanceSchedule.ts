import { MaintenanceRecord, ReminderType, Vehicle } from '../types';
import {
  calculateAverageWeeklyKm,
  calculateNextMaintenance,
  estimateCurrentOdometer,
  getDaysUntilDue,
} from './maintenance';
import { idsMatch } from '../utils/id';
import { loadNotificationPreferences } from '../utils/notificationPreferences';

export interface ScheduledMaintenanceReminder {
  vehicle: Vehicle;
  reminderType: ReminderType;
  dueDate: Date;
  daysRemaining: number;
  isOverdue: boolean;
  isUpcoming: boolean;
  nextOdometer: number;
  kmRemaining: number;
}

export function getScheduledMaintenanceReminders(
  vehicles: Vehicle[],
  maintenanceRecords: MaintenanceRecord[],
  reminderTypes: ReminderType[],
): ScheduledMaintenanceReminder[] {
  const remindersList: ScheduledMaintenanceReminder[] = [];
  const notificationPreferences = loadNotificationPreferences();

  vehicles.forEach((vehicle) => {
    const vehicleRecords = maintenanceRecords.filter((r) => idsMatch(r.vehicleId, vehicle.id));
    const calculatedWeeklyKm = calculateAverageWeeklyKm(vehicleRecords);
    const effectiveVehicle = {
      ...vehicle,
      averageWeeklyKm: vehicle.isAverageWeeklyKmManual
        ? vehicle.averageWeeklyKm
        : calculatedWeeklyKm,
    };

    const estimatedOdometer = estimateCurrentOdometer(effectiveVehicle, vehicleRecords);

    reminderTypes.forEach((type) => {
      const typeRecords = vehicleRecords
        .filter((r) => idsMatch(r.reminderTypeId, type.id))
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

      const lastRecord = typeRecords[0];
      if (!lastRecord) return;

      const reminder = calculateNextMaintenance(
        lastRecord,
        effectiveVehicle,
        type,
        estimatedOdometer,
      );
      const dueDate = reminder.estimatedNextMaintenanceDate || reminder.nextChangeDate;
      const daysRemaining = getDaysUntilDue(dueDate);

      remindersList.push({
        vehicle,
        reminderType: type,
        dueDate,
        daysRemaining,
        isOverdue: daysRemaining < 0,
        isUpcoming:
          daysRemaining >= 0 &&
          (daysRemaining <= notificationPreferences.daysBeforeReminder ||
            reminder.kmRemaining <= notificationPreferences.kmBeforeReminder),
        nextOdometer: reminder.nextChangeOdometer,
        kmRemaining: reminder.kmRemaining,
      });
    });
  });

  return remindersList.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
}
