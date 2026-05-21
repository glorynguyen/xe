import { useState, useMemo } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { formatCurrency } from '../utils/formatting';
import { formatOdometerReading } from '../services/maintenance';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import '../styles/CostAnalytics.css';

interface CostAnalyticsProps {
  onNavigate: (page: Page, vehicleId?: string) => void;
}

export default function CostAnalytics({ onNavigate }: CostAnalyticsProps) {
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { reminderTypes, loading: typesLoading } = useReminderTypes();
  const { currency } = useCurrency();

  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('all');
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);
  const [hoveredBarIndex, setHoveredBarIndex] = useState<number | null>(null);

  // Filter records based on selected vehicle
  const filteredRecords = useMemo(() => {
    if (selectedVehicleId === 'all') {
      return maintenanceRecords;
    }
    return maintenanceRecords.filter(r => idsMatch(r.vehicleId, selectedVehicleId));
  }, [maintenanceRecords, selectedVehicleId]);

  // Aggregate Stats
  const stats = useMemo(() => {
    const recordsWithCost = filteredRecords.filter(r => r.cost !== undefined && r.cost !== null);
    const totalSpend = recordsWithCost.reduce((sum, r) => sum + (r.cost || 0), 0);
    const serviceCount = filteredRecords.length;
    
    let maxExpense = 0;
    let maxExpenseType = '';
    recordsWithCost.forEach(r => {
      if ((r.cost || 0) > maxExpense) {
        maxExpense = r.cost || 0;
        const type = reminderTypes.find(t => idsMatch(t.id, r.reminderTypeId));
        maxExpenseType = type ? type.name : 'Other';
      }
    });

    // Cost per kilometer logic
    let costPerKm = 0;
    if (selectedVehicleId !== 'all') {
      const vehicleRecords = filteredRecords.filter(r => r.odometer > 0);
      if (vehicleRecords.length >= 2) {
        const sorted = [...vehicleRecords].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
        const odometerDelta = sorted[sorted.length - 1].odometer - sorted[0].odometer;
        if (odometerDelta > 0) {
          costPerKm = totalSpend / odometerDelta;
        }
      }
    }

    return {
      totalSpend,
      serviceCount,
      maxExpense,
      maxExpenseType,
      costPerKm
    };
  }, [filteredRecords, reminderTypes, selectedVehicleId]);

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

    filteredRecords.forEach(r => {
      if (r.cost === undefined || r.cost === null) return;
      const typeId = r.reminderTypeId;
      const type = reminderTypes.find(t => idsMatch(t.id, typeId));
      const typeName = type ? type.name : 'Uncategorized';
      
      const existing = map.get(typeId) || { name: typeName, cost: 0, color: '' };
      existing.cost += r.cost;
      map.set(typeId, existing);
    });

    const entries = Array.from(map.entries()).map(([id, item], idx) => ({
      id,
      name: item.name,
      cost: item.cost,
      color: colors[idx % colors.length]
    })).sort((a, b) => b.cost - a.cost);

    const totalCost = entries.reduce((sum, item) => sum + item.cost, 0);

    return entries.map(item => ({
      ...item,
      percentage: totalCost > 0 ? (item.cost / totalCost) * 100 : 0
    }));
  }, [filteredRecords, reminderTypes]);

  // Spend by Month for Bar Chart (Last 6 Months)
  const monthlySpendTrend = useMemo(() => {
    const monthsData: { label: string; cost: number; key: string }[] = [];
    const today = new Date();
    
    // Generate last 6 months keys
    for (let i = 5; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const label = d.toLocaleString('default', { month: 'short' });
      const year = d.getFullYear().toString().slice(-2);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthsData.push({ label: `${label} '${year}`, cost: 0, key });
    }

    filteredRecords.forEach(r => {
      if (r.cost === undefined || r.cost === null) return;
      const rDate = new Date(r.date);
      const rKey = `${rDate.getFullYear()}-${String(rDate.getMonth() + 1).padStart(2, '0')}`;
      const found = monthsData.find(m => m.key === rKey);
      if (found) {
        found.cost += r.cost;
      }
    });

    const maxMonthlySpend = Math.max(...monthsData.map(m => m.cost), 1);

    return monthsData.map(m => ({
      ...m,
      heightPercentage: (m.cost / maxMonthlySpend) * 100
    }));
  }, [filteredRecords]);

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
        dashOffset
      });
    }
    return segments;
  }, [categorySpend]);

  const isLoading = vehiclesLoading || recordsLoading || typesLoading;

  return (
    <div className="cost-analytics-page">
      <header className="analytics-header">
        <button 
          className="back-btn" 
          onClick={() => onNavigate('dashboard')}
          aria-label="Back to dashboard"
        >
          ←
        </button>
        <h1>Cost Analytics</h1>
        <div className="vehicle-selector-wrapper">
          <select
            value={selectedVehicleId}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="vehicle-dropdown"
            aria-label="Select Vehicle"
          >
            <option value="all">All Vehicles</option>
            {vehicles.map(v => (
              <option key={v.id} value={v.id}>{v.nickname}</option>
            ))}
          </select>
        </div>
      </header>

      {isLoading ? (
        <div className="loading-state">
          <div className="spinner"></div>
          <p>Analyzing spends...</p>
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon">📊</span>
          <h2>No expenses recorded</h2>
          <p>Add a maintenance record with service costs to view visual spending analytics and breakdowns here.</p>
          <button 
            className="btn-primary"
            onClick={() => {
              if (vehicles.length > 0) {
                onNavigate('add-maintenance-record', vehicles[0].id);
              } else {
                onNavigate('add-vehicle');
              }
            }}
          >
            {vehicles.length > 0 ? 'Log Maintenance Cost' : 'Add a Vehicle'}
          </button>
        </div>
      ) : (
        <main className="analytics-content">
          {/* Key Stat Cards */}
          <section className="stats-grid">
            <div className="stat-card spend-summary-card">
              <h3>Total Spending</h3>
              <div className="stat-value highlight-value">
                {formatCurrency(stats.totalSpend, currency)}
              </div>
              <p className="stat-sub">{stats.serviceCount} service entries total</p>
            </div>

            {selectedVehicleId !== 'all' && stats.costPerKm > 0 && (
              <div className="stat-card">
                <h3>Cost per Kilometer</h3>
                <div className="stat-value">
                  {formatCurrency(stats.costPerKm, currency)}<span className="unit-label">/km</span>
                </div>
                <p className="stat-sub">Based on logged odometer history</p>
              </div>
            )}

            {stats.maxExpense > 0 && (
              <div className="stat-card">
                <h3>Highest Expense</h3>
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
                <h3>Spend by Service Category</h3>
                <div className="donut-chart-container">
                  <div className="svg-container">
                    <svg viewBox="0 0 42 42" className="donut-svg">
                      <circle cx="21" cy="21" r="15.91549430918954" fill="transparent" stroke="var(--border-color)" strokeWidth="3"></circle>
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
                            strokeWidth: hoveredCategory === segment.id ? '5' : '4'
                          }}
                        />
                      ))}
                    </svg>
                    <div className="donut-center-text">
                      <span className="center-label">Categories</span>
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
                        <span className="color-dot" style={{ backgroundColor: segment.color }}></span>
                        <span className="category-name">{segment.name}</span>
                        <span className="category-value">{formatCurrency(segment.cost, currency)}</span>
                        <span className="category-percent">{segment.percentage.toFixed(1)}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Monthly Trend Bar Chart */}
            <div className="chart-wrapper trend-card">
              <h3>Monthly Expenditures (Last 6 Months)</h3>
              <div className="bar-chart-container">
                <div className="bars-y-axis">
                  <span className="axis-label-max">{formatCurrency(Math.max(...monthlySpendTrend.map(m => m.cost), 1), currency)}</span>
                  <span className="axis-label-mid">{formatCurrency(Math.max(...monthlySpendTrend.map(m => m.cost), 1) / 2, currency)}</span>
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
                          <div className="bar-tooltip">
                            {formatCurrency(m.cost, currency)}
                          </div>
                        )}
                        <div 
                          className="bar-fill" 
                          style={{ 
                            height: `${m.heightPercentage}%`,
                            backgroundColor: hoveredBarIndex === idx ? 'var(--primary-color)' : 'rgba(99, 102, 241, 0.7)'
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
            <h3>Recent Expenses List</h3>
            <div className="table-responsive">
              <table className="expenses-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Service Category</th>
                    <th>Odometer</th>
                    <th className="text-right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRecords
                    .filter(r => r.cost !== undefined && r.cost !== null)
                    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                    .slice(0, 10)
                    .map(record => {
                      const type = reminderTypes.find(t => idsMatch(t.id, record.reminderTypeId));
                      return (
                        <tr key={record.id}>
                          <td>{new Date(record.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                          <td className="font-semibold">{type ? type.name : 'Other'}</td>
                          <td className="text-muted">{formatOdometerReading(record.odometer)}</td>
                          <td className="text-right font-bold">{formatCurrency(record.cost || 0, currency)}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
