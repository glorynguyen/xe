import { useMemo } from 'react';
import { Vehicle, MaintenanceRecord, ReminderType, MaintenanceReminder } from '../types';
import {
  calculateNextMaintenance,
  isMaintenanceDue,
  getDaysUntilDue,
} from '../services/maintenance';
import { formatCurrency } from '../utils/formatting';
import { loadNotificationPreferences } from '../utils/notificationPreferences';
import { useCurrency } from '../hooks/useCurrency';
import { idsMatch } from '../utils/id';
import './DashboardStats.css';

interface DashboardStatsProps {
  vehicles: Vehicle[];
  maintenanceRecords: MaintenanceRecord[];
  reminderTypes: ReminderType[];
  loading?: boolean;
}

interface Stats {
  totalVehicles: number;
  totalRecords: number;
  upcomingCount: number;
  overdueCount: number;
  totalSpend: number;
}

export default function DashboardStats({
  vehicles,
  maintenanceRecords,
  reminderTypes,
  loading = false,
}: DashboardStatsProps) {
  const { currency } = useCurrency();
  const notificationPreferences = useMemo(() => loadNotificationPreferences(), []);
  const stats = useMemo<Stats>(() => {
    if (loading || !vehicles.length) {
      return {
        totalVehicles: vehicles.length,
        totalRecords: maintenanceRecords.length,
        upcomingCount: 0,
        overdueCount: 0,
        totalSpend: 0,
      };
    }

    let upcomingCount = 0;
    let overdueCount = 0;
    const totalSpend = maintenanceRecords.reduce((sum, record) => sum + (record.cost || 0), 0);

    vehicles.forEach((vehicle) => {
      const vehicleRecords = maintenanceRecords.filter((r) => idsMatch(r.vehicleId, vehicle.id));

      reminderTypes.forEach((type) => {
        const lastRecord = vehicleRecords
          .filter((r) => idsMatch(r.reminderTypeId, type.id))
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];

        if (lastRecord) {
          const reminder = calculateNextMaintenance(
            lastRecord,
            vehicle,
            type,
          ) as MaintenanceReminder | null;
          if (reminder) {
            const daysUntil = getDaysUntilDue(reminder.nextChangeDate);

            if (
              isMaintenanceDue(
                reminder,
                0,
                notificationPreferences.daysBeforeReminder,
                notificationPreferences.kmBeforeReminder,
              )
            ) {
              if (daysUntil < 0) {
                overdueCount++;
              } else {
                upcomingCount++;
              }
            } else if (daysUntil <= 30 && daysUntil >= 0) {
              upcomingCount++;
            }
          }
        }
      });
    });

    return {
      totalVehicles: vehicles.length,
      totalRecords: maintenanceRecords.length,
      upcomingCount,
      overdueCount,
      totalSpend,
    };
  }, [vehicles, maintenanceRecords, reminderTypes, loading, notificationPreferences]);

  if (loading) {
    return (
      <div className="dashboard-stats loading">
        <div className="stats-skeleton"></div>
      </div>
    );
  }

  return (
    <div className="dashboard-stats" data-testid="dashboard-stats">
      <div className="stats-grid">
        <div className="stat-card" data-testid="stat-vehicles">
          <div className="stat-icon">🚗</div>
          <div className="stat-content">
            <span className="stat-value">{stats.totalVehicles}</span>
            <span className="stat-label">Vehicles</span>
          </div>
        </div>

        <div className="stat-card" data-testid="stat-records">
          <div className="stat-icon">📝</div>
          <div className="stat-content">
            <span className="stat-value">{stats.totalRecords}</span>
            <span className="stat-label">Records</span>
          </div>
        </div>

        <div className="stat-card" data-testid="stat-spend">
          <div className="stat-icon">💰</div>
          <div className="stat-content">
            <span className="stat-value">{formatCurrency(stats.totalSpend, currency, true)}</span>
            <span className="stat-label">Total Spent</span>
          </div>
        </div>

        <div className="stat-card upcoming" data-testid="stat-upcoming">
          <div className="stat-icon">📅</div>
          <div className="stat-content">
            <span className="stat-value">{stats.upcomingCount}</span>
            <span className="stat-label">Upcoming</span>
          </div>
        </div>

        <div
          className={`stat-card ${stats.overdueCount > 0 ? 'overdue' : ''}`}
          data-testid="stat-overdue"
        >
          <div className="stat-icon">⚠️</div>
          <div className="stat-content">
            <span className="stat-value">{stats.overdueCount}</span>
            <span className="stat-label">Overdue</span>
          </div>
        </div>
      </div>
    </div>
  );
}
