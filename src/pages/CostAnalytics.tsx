import { useState, useMemo } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useCurrency } from '../hooks/useCurrency';
import { formatCurrency } from '../utils/formatting';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import { Button, FormField, Select } from '../components/ui';
import { useLanguage } from '../contexts/LanguageProvider';
import '../styles/CostAnalytics.css';

interface CostAnalyticsProps {
  onNavigate: (page: Page, vehicleId?: string) => void;
}

interface ExpenseEntry {
  id: string;
  vehicleId: string;
  date: Date;
  odometer: number;
  categoryId: string;
  categoryName: string;
  amount: number;
}

export default function CostAnalytics({ onNavigate }: CostAnalyticsProps) {
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { reminderTypes, loading: typesLoading } = useReminderTypes();
  const { fuelRecords, loading: fuelLoading } = useFuelRecords();
  const { currency } = useCurrency();
  const { formatDistance, distanceLabel, toDisplay } = useFormatDistance();
  const { t, locale } = useLanguage();

  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('all');
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);
  const [hoveredBarIndex, setHoveredBarIndex] = useState<number | null>(null);

  // Filter records based on selected vehicle
  const filteredRecords = useMemo(() => {
    if (selectedVehicleId === 'all') {
      return maintenanceRecords;
    }
    return maintenanceRecords.filter((r) => idsMatch(r.vehicleId, selectedVehicleId));
  }, [maintenanceRecords, selectedVehicleId]);

  const filteredFuelRecords = useMemo(() => {
    if (selectedVehicleId === 'all') {
      return fuelRecords;
    }
    return fuelRecords.filter((r) => idsMatch(r.vehicleId, selectedVehicleId));
  }, [fuelRecords, selectedVehicleId]);

  const expenseEntries = useMemo<ExpenseEntry[]>(() => {
    const maintenanceExpenses = filteredRecords
      .filter((r) => r.cost !== undefined && r.cost !== null)
      .map((record) => {
        const type = reminderTypes.find((t) => idsMatch(t.id, record.reminderTypeId));
        return {
          id: `maintenance-${record.id}`,
          vehicleId: record.vehicleId.toString(),
          date: new Date(record.date),
          odometer: record.odometer,
          categoryId: record.reminderTypeId.toString(),
          categoryName: type ? type.name : 'Other',
          amount: record.cost || 0,
        };
      });

    const fuelExpenses = filteredFuelRecords
      .filter((r) => r.totalCost !== undefined && r.totalCost !== null)
      .map((record) => ({
        id: `fuel-${record.id}`,
        vehicleId: record.vehicleId.toString(),
        date: new Date(record.date),
        odometer: record.odometer,
        categoryId: 'fuel',
        categoryName: 'Fuel',
        amount: record.totalCost || 0,
      }));

    return [...maintenanceExpenses, ...fuelExpenses];
  }, [filteredRecords, filteredFuelRecords, reminderTypes]);

  // Aggregate Stats
  const stats = useMemo(() => {
    const totalSpend = expenseEntries.reduce((sum, entry) => sum + entry.amount, 0);
    const expenseCount = expenseEntries.length;

    let maxExpense = 0;
    let maxExpenseType = '';
    expenseEntries.forEach((entry) => {
      if (entry.amount > maxExpense) {
        maxExpense = entry.amount;
        maxExpenseType = entry.categoryName;
      }
    });

    // Cost per kilometer logic
    let costPerKm = 0;
    if (selectedVehicleId !== 'all') {
      const vehicleExpenses = expenseEntries.filter((entry) => entry.odometer > 0);
      if (vehicleExpenses.length >= 2) {
        const sorted = [...vehicleExpenses].sort((a, b) => a.date.getTime() - b.date.getTime());
        const odometerDelta = sorted[sorted.length - 1].odometer - sorted[0].odometer;
        const displayDelta = toDisplay(odometerDelta);
        if (displayDelta > 0) {
          costPerKm = totalSpend / displayDelta;
        }
      }
    }

    return {
      totalSpend,
      expenseCount,
      maxExpense,
      maxExpenseType,
      costPerKm,
    };
  }, [expenseEntries, selectedVehicleId, toDisplay]);

  // Spend by category for donut chart
  const categorySpend = useMemo(() => {
    const map = new Map<string, { name: string; cost: number; color: string }>();

    // Primary aesthetic color palette for categories
    const colors = [
      '#6366f1', // Indigo
      '#10b981', // Emerald
      '#3b82f6', // Blue
      '#f59e0b', // Amber
      '#ec4899', // Pink
      '#8b5cf6', // Violet
      '#14b8a6', // Teal
      '#f43f5e', // Rose
    ];

    expenseEntries.forEach((entry) => {
      const existing = map.get(entry.categoryId) || {
        name: entry.categoryName,
        cost: 0,
        color: '',
      };
      existing.cost += entry.amount;
      map.set(entry.categoryId, existing);
    });

    const entries = Array.from(map.entries())
      .map(([id, item], idx) => ({
        id,
        name: item.name,
        cost: item.cost,
        color: colors[idx % colors.length],
      }))
      .sort((a, b) => b.cost - a.cost);

    const totalCost = entries.reduce((sum, item) => sum + item.cost, 0);

    return entries.map((item) => ({
      ...item,
      percentage: totalCost > 0 ? (item.cost / totalCost) * 100 : 0,
    }));
  }, [expenseEntries]);

  // Spend by Month for Bar Chart (Last 6 Months)
  const monthlySpendTrend = useMemo(() => {
    const monthsData: { label: string; cost: number; key: string }[] = [];
    const today = new Date();

    // Generate last 6 months keys
    for (let i = 5; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const label = d.toLocaleString(locale, { month: 'short' });
      const year = d.getFullYear().toString().slice(-2);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthsData.push({ label: `${label} '${year}`, cost: 0, key });
    }

    expenseEntries.forEach((entry) => {
      const rDate = entry.date;
      const rKey = `${rDate.getFullYear()}-${String(rDate.getMonth() + 1).padStart(2, '0')}`;
      const found = monthsData.find((m) => m.key === rKey);
      if (found) {
        found.cost += entry.amount;
      }
    });

    const maxMonthlySpend = Math.max(...monthsData.map((m) => m.cost), 1);

    return monthsData.map((m) => ({
      ...m,
      heightPercentage: (m.cost / maxMonthlySpend) * 100,
    }));
  }, [expenseEntries]);

  // Donut Chart Segment Calculations
  const donutSegments = useMemo(() => {
    let accumulatedPercent = 0;
    const segments = [];
    for (const item of categorySpend) {
      const startPercent = accumulatedPercent;
      const endPercent = startPercent + item.percentage;
      accumulatedPercent = endPercent;

      // Circular path segment using stroke-dasharray approach
      const dashArray = `${item.percentage} ${100 - item.percentage}`;
      const dashOffset = 100 - startPercent + 25; // +25 start from top (12 o'clock)

      segments.push({
        ...item,
        dashArray,
        dashOffset,
      });
    }
    return segments;
  }, [categorySpend]);

  const isLoading = vehiclesLoading || recordsLoading || typesLoading || fuelLoading;

  return (
    <div className="cost-analytics-page">
      <header className="analytics-header">
        <Button
          variant="ghost"
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label={t('backToDashboardLower')}
        >
          ←
        </Button>
        <h1>{t('costAnalytics')}</h1>
        <FormField
          id="cost-analytics-vehicle-filter"
          label={t('selectVehicle')}
          className="vehicle-selector-wrapper"
        >
          <Select
            value={selectedVehicleId}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="vehicle-dropdown"
            aria-label={t('selectVehicle')}
          >
            <option value="all">{t('allVehicles')}</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.nickname}
              </option>
            ))}
          </Select>
        </FormField>
      </header>

      {isLoading ? (
        <div className="loading-state">
          <div className="spinner"></div>
          <p>{t('analyzingSpending')}</p>
        </div>
      ) : expenseEntries.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon">📊</span>
          <h2>{t('noExpenses')}</h2>
          <p>
            {t('addCostsHint')}
          </p>
          <Button
            variant="primary"
            className="btn-primary"
            onClick={() => {
              if (vehicles.length > 0) {
                onNavigate('add-maintenance-record', vehicles[0].id);
              } else {
                onNavigate('add-vehicle');
              }
            }}
          >
            {vehicles.length > 0 ? t('logMaintenanceCost') : t('addAVehicle')}
          </Button>
        </div>
      ) : (
        <main className="analytics-content">
          {/* Key Stat Cards */}
          <section className="stats-grid">
            <div className="stat-card spend-summary-card">
              <h3>{t('totalSpending')}</h3>
              <div className="stat-value highlight-value">
                {formatCurrency(stats.totalSpend, currency)}
              </div>
              <p className="stat-sub">{stats.expenseCount} {t('expenseEntriesTotal')}</p>
            </div>

            {selectedVehicleId !== 'all' && stats.costPerKm > 0 && (
              <div className="stat-card">
                <h3>{t('costPerDistance')} {distanceLabel === 'mi' ? t('mile') : t('kilometer')}</h3>
                <div className="stat-value">
                  {formatCurrency(stats.costPerKm, currency)}
                  <span className="unit-label">/{distanceLabel}</span>
                </div>
                <p className="stat-sub">{t('basedOnOdometer')}</p>
              </div>
            )}

            {stats.maxExpense > 0 && (
              <div className="stat-card">
                <h3>{t('highestExpense')}</h3>
                <div className="stat-value truncate">
                  {formatCurrency(stats.maxExpense, currency)}
                </div>
                <p className="stat-sub">For: {stats.maxExpenseType}</p>
              </div>
            )}
          </section>

          {/* Charts Row */}
          <section className="charts-container">
            {/* Category Donut Chart */}
            {categorySpend.length > 0 ? (
              <div className="chart-wrapper donut-card">
                <h3>{t('spendByCategory')}</h3>
                <div className="donut-chart-container">
                  <div className="svg-container">
                    <svg viewBox="0 0 42 42" className="donut-svg">
                      <circle
                        cx="21"
                        cy="21"
                        r="15.91549430918954"
                        fill="transparent"
                        stroke="var(--border-color)"
                        strokeWidth="3"
                      ></circle>
                      {donutSegments.map((segment) => (
                        <circle
                          key={segment.id}
                          cx="21"
                          cy="21"
                          r="15.91549430918954"
                          fill="transparent"
                          stroke={segment.color}
                          strokeWidth="4"
                          strokeDasharray={segment.dashArray}
                          strokeDashoffset={segment.dashOffset}
                          className="donut-segment"
                          onMouseEnter={() => setHoveredCategory(segment.id)}
                          onMouseLeave={() => setHoveredCategory(null)}
                          style={{
                            transformOrigin: 'center',
                            transition: 'stroke-width 0.2s',
                            strokeWidth: hoveredCategory === segment.id ? '5' : '4',
                          }}
                        />
                      ))}
                    </svg>
                    <div className="donut-center-text">
                      <span className="center-label">{t('categories')}</span>
                      <span className="center-count">{categorySpend.length}</span>
                    </div>
                  </div>

                  <div className="donut-legend">
                    {categorySpend.map((segment) => (
                      <div
                        key={segment.id}
                        className={`legend-item ${hoveredCategory === segment.id ? 'hovered' : ''}`}
                        onMouseEnter={() => setHoveredCategory(segment.id)}
                        onMouseLeave={() => setHoveredCategory(null)}
                      >
                        <span
                          className="color-dot"
                          style={{ backgroundColor: segment.color }}
                        ></span>
                        <span className="category-name">{segment.name}</span>
                        <span className="category-value">
                          {formatCurrency(segment.cost, currency)}
                        </span>
                        <span className="category-percent">{segment.percentage.toFixed(1)}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Monthly Trend Bar Chart */}
            <div className="chart-wrapper trend-card">
              <h3>{t('monthlyExpenditures')}</h3>
              <div className="bar-chart-container">
                <div className="bars-y-axis">
                  <span className="axis-label-max">
                    {formatCurrency(Math.max(...monthlySpendTrend.map((m) => m.cost), 1), currency)}
                  </span>
                  <span className="axis-label-mid">
                    {formatCurrency(
                      Math.max(...monthlySpendTrend.map((m) => m.cost), 1) / 2,
                      currency,
                    )}
                  </span>
                  <span className="axis-label-zero">{formatCurrency(0, currency)}</span>
                </div>

                <div className="bars-area">
                  {monthlySpendTrend.map((m, idx) => (
                    <div
                      key={m.key}
                      className="bar-column"
                      onMouseEnter={() => setHoveredBarIndex(idx)}
                      onMouseLeave={() => setHoveredBarIndex(null)}
                    >
                      <div className="bar-wrapper">
                        {hoveredBarIndex === idx && m.cost > 0 && (
                          <div className="bar-tooltip">{formatCurrency(m.cost, currency)}</div>
                        )}
                        <div
                          className="bar-fill"
                          style={{
                            height: `${m.heightPercentage}%`,
                            backgroundColor:
                              hoveredBarIndex === idx
                                ? 'var(--primary-color)'
                                : 'rgba(99, 102, 241, 0.7)',
                          }}
                        />
                      </div>
                      <span className="bar-label">{m.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Expenses Table */}
          <section className="expenses-table-card">
            <h3>{t('recentExpenses')}</h3>
            <div className="table-responsive">
              <table className="expenses-table">
                <thead>
                  <tr>
                    <th>{t('date')}</th>
                    <th>{t('serviceCategory')}</th>
                    <th>{t('odometer')}</th>
                    <th className="text-right">{t('cost')}</th>
                  </tr>
                </thead>
                <tbody>
                  {expenseEntries
                    .sort((a, b) => b.date.getTime() - a.date.getTime())
                    .slice(0, 10)
                    .map((entry) => (
                      <tr key={entry.id}>
                        <td>
                          {entry.date.toLocaleDateString(locale, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </td>
                        <td className="font-semibold">{entry.categoryName}</td>
                        <td className="text-muted">{formatDistance(entry.odometer)}</td>
                        <td className="text-right font-bold">
                          {formatCurrency(entry.amount, currency)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
