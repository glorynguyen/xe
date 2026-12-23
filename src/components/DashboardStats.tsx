import { useMemo } from 'react';
import {
  Vehicle,
  MaintenanceRecord,
  ReminderType,
  MaintenanceReminder,
  FuelRecord,
} from '../types';
import {
  calculateNextMaintenance,
  isMaintenanceDue,
  getDaysUntilDue,
  isValidDateValue,
} from '../services/maintenance';
import { formatCurrency } from '../utils/formatting';
import { summarizeFuelRecords, formatFuelEfficiency } from '../utils/fuel';
import { loadNotificationPreferences } from '../utils/notificationPreferences';
import { useCurrency } from '../hooks/useCurrency';
import { useLanguage } from '../contexts/LanguageProvider';
import { idsMatch } from '../utils/id';
import './DashboardStats.css';

interface DashboardStatsProps {
  vehicles: Vehicle[];
  maintenanceRecords: MaintenanceRecord[];
  reminderTypes: ReminderType[];
  fuelRecords?: FuelRecord[];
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
  fuelRecords = [],
  loading = false,
}: DashboardStatsProps) {
  const { t, locale } = useLanguage();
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
          .filter((r) => idsMatch(r.reminderTypeId, type.id) && isValidDateValue(r.date))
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

  const fuelSummary = useMemo(() => summarizeFuelRecords(fuelRecords), [fuelRecords]);

  const monthlySpendTrend = useMemo(() => {
    if (loading || !maintenanceRecords.length) return [];

    const monthsData: { label: string; cost: number; key: string }[] = [];
    const today = new Date();

    // Generate last 6 months
    for (let i = 5; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const label = d.toLocaleString(locale, { month: 'short' });
      const year = d.getFullYear().toString().slice(-2);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthsData.push({ label: `${label} '${year}`, cost: 0, key });
    }

    maintenanceRecords.forEach((entry) => {
      if (entry.cost === undefined || entry.cost === null || !isValidDateValue(entry.date)) return;
      const rDate = new Date(entry.date);
      const rKey = `${rDate.getFullYear()}-${String(rDate.getMonth() + 1).padStart(2, '0')}`;
      const found = monthsData.find((m) => m.key === rKey);
      if (found) {
        found.cost += entry.cost;
      }
    });

    const maxMonthlySpend = Math.max(...monthsData.map((m) => m.cost), 1);

    return monthsData.map((m) => ({
      ...m,
      heightPercentage: (m.cost / maxMonthlySpend) * 100,
    }));
  }, [maintenanceRecords, loading]);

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
            <span className="stat-label">{t('vehicles')}</span>
          </div>
        </div>

        <div className="stat-card" data-testid="stat-records">
          <div className="stat-icon">📝</div>
          <div className="stat-content">
            <span className="stat-value">{stats.totalRecords}</span>
            <span className="stat-label">{t('records')}</span>
          </div>
        </div>

        <div className="stat-card" data-testid="stat-spend">
          <div className="stat-icon">💰</div>
          <div className="stat-content">
            <span className="stat-value">{formatCurrency(stats.totalSpend, currency, true)}</span>
            <span className="stat-label">{t('totalSpent')}</span>
          </div>
        </div>

        <div className="stat-card upcoming" data-testid="stat-upcoming">
          <div className="stat-icon">📅</div>
          <div className="stat-content">
            <span className="stat-value">{stats.upcomingCount}</span>
            <span className="stat-label">{t('upcomingStat')}</span>
          </div>
        </div>

        <div
          className={`stat-card ${stats.overdueCount > 0 ? 'overdue' : ''}`}
          data-testid="stat-overdue"
        >
          <div className="stat-icon">⚠️</div>
          <div className="stat-content">
            <span className="stat-value">{stats.overdueCount}</span>
            <span className="stat-label">{t('overdueStat')}</span>
          </div>
        </div>

        {fuelRecords.length > 0 && (
          <div className="stat-card" data-testid="stat-fuel">
            <div className="stat-icon">⛽</div>
            <div className="stat-content">
              <span className="stat-value">
                {formatCurrency(fuelSummary.totalCost, currency, true)}
              </span>
              <span className="stat-label">
                {t('fuel')} • {formatFuelEfficiency(fuelSummary.averageKmPerLiter)}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Spend Trend Mini Chart */}
      {stats.totalSpend > 0 && monthlySpendTrend.length > 0 && (
        <div className="stats-trend-chart animate-fade-in" data-testid="stats-trend-chart">
          <div className="chart-header">
            <h4>{t('sixMonthSpendTrend')}</h4>
            <span className="chart-info-tag">{t('multiCurrencyAggregated')}</span>
          </div>
          <div className="mini-bar-chart">
            {monthlySpendTrend.map((m) => (
              <div
                key={m.key}
                className="mini-bar-col"
                title={`${m.label}: ${formatCurrency(m.cost, currency, true)}`}
              >
                <div className="mini-bar-wrapper">
                  <div
                    className="mini-bar-fill"
                    style={{ height: `${Math.max(m.heightPercentage, 4)}%` }}
                  />
                  {m.cost > 0 && (
                    <div className="mini-bar-tooltip">{formatCurrency(m.cost, currency, true)}</div>
                  )}
                </div>
                <span className="mini-bar-label">{m.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
