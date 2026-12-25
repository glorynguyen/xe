import { useState, useMemo, FormEvent } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useParts } from '../hooks/useParts';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useCurrency } from '../hooks/useCurrency';
import { formatCurrency } from '../utils/formatting';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { idsMatch } from '../utils/id';
import { Page, Vehicle } from '../types';
import toast from 'react-hot-toast';
import { Button, FormField, Select } from '../components/ui';
import '../styles/TCODashboard.css';

interface TCODashboardProps {
  onNavigate: (page: Page, vehicleId?: string) => void;
  initialVehicleId?: string;
}

interface TCOCategoryBreakdown {
  id: string;
  name: string;
  icon: string;
  cost: number;
  percentage: number;
  color: string;
}

// Formats a Date object or string as local 'YYYY-MM-DD' for date inputs without UTC shift
const formatLocalDateInput = (dateVal?: string | Date | null): string => {
  if (!dateVal) return '';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Parses a local 'YYYY-MM-DD' date input string to a local Date object without UTC shift
const parseLocalDateString = (dateStr: string): Date | undefined => {
  if (!dateStr || !dateStr.includes('-')) return undefined;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((p) => isNaN(p))) return undefined;
  const [year, month, day] = parts;
  return new Date(year, month - 1, day);
};

export default function TCODashboard({ onNavigate, initialVehicleId }: TCODashboardProps) {
  const { vehicles, updateVehicle, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { fuelRecords, loading: fuelLoading } = useFuelRecords();
  const { parts, loading: partsLoading } = useParts();
  const { documents, loading: docsLoading } = useVehicleDocuments();
  const { currency } = useCurrency();
  const { formatDistance, distanceLabel, toDisplay } = useFormatDistance();

  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(initialVehicleId || 'all');
  const [prevInitialVehicleId, setPrevInitialVehicleId] = useState(initialVehicleId);

  // Sync selection when the navigation prop changes (https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes)
  if (initialVehicleId !== prevInitialVehicleId) {
    setPrevInitialVehicleId(initialVehicleId);
    if (initialVehicleId) {
      setSelectedVehicleId(initialVehicleId);
    }
  }

  const [showConfigModal, setShowConfigModal] = useState(false);
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);

  // Vehicle Financial Config Form State
  const [purchasePrice, setPurchasePrice] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [purchaseOdometer, setPurchaseOdometer] = useState('');
  const [estimatedResaleValue, setEstimatedResaleValue] = useState('');
  const [monthlyLoanPayment, setMonthlyLoanPayment] = useState('');
  const [loanTermMonths, setLoanTermMonths] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  const selectedVehicle = useMemo(() => {
    if (selectedVehicleId === 'all') return null;
    return vehicles.find((v) => idsMatch(v.id, selectedVehicleId)) || null;
  }, [vehicles, selectedVehicleId]);

  // Open config modal with selected vehicle data
  const handleOpenConfig = (v?: Vehicle | null) => {
    const target = v || selectedVehicle || (vehicles.length > 0 ? vehicles[0] : null);
    if (!target) {
      toast.error('Please add a vehicle first');
      return;
    }
    setEditingVehicleId(target.id);
    setPurchasePrice(
      target.purchasePrice !== undefined && target.purchasePrice !== null
        ? target.purchasePrice.toString()
        : '',
    );
    setPurchaseDate(formatLocalDateInput(target.purchaseDate));
    setPurchaseOdometer(
      target.purchaseOdometer !== undefined && target.purchaseOdometer !== null
        ? target.purchaseOdometer.toString()
        : '',
    );
    setEstimatedResaleValue(
      target.estimatedResaleValue !== undefined && target.estimatedResaleValue !== null
        ? target.estimatedResaleValue.toString()
        : '',
    );
    setMonthlyLoanPayment(
      target.monthlyLoanPayment !== undefined && target.monthlyLoanPayment !== null
        ? target.monthlyLoanPayment.toString()
        : '',
    );
    setLoanTermMonths(
      target.loanTermMonths !== undefined && target.loanTermMonths !== null
        ? target.loanTermMonths.toString()
        : '',
    );
    setShowConfigModal(true);
  };

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingVehicleId) return;

    try {
      setSavingConfig(true);
      await updateVehicle(editingVehicleId, {
        purchasePrice:
          purchasePrice.trim() !== '' && !isNaN(parseFloat(purchasePrice))
            ? parseFloat(purchasePrice)
            : null,
        purchaseDate: purchaseDate ? parseLocalDateString(purchaseDate) : null,
        purchaseOdometer:
          purchaseOdometer.trim() !== '' && !isNaN(parseInt(purchaseOdometer, 10))
            ? parseInt(purchaseOdometer, 10)
            : null,
        estimatedResaleValue:
          estimatedResaleValue.trim() !== '' && !isNaN(parseFloat(estimatedResaleValue))
            ? parseFloat(estimatedResaleValue)
            : null,
        monthlyLoanPayment:
          monthlyLoanPayment.trim() !== '' && !isNaN(parseFloat(monthlyLoanPayment))
            ? parseFloat(monthlyLoanPayment)
            : null,
        loanTermMonths:
          loanTermMonths.trim() !== '' && !isNaN(parseInt(loanTermMonths, 10))
            ? parseInt(loanTermMonths, 10)
            : null,
      });

      toast.success('Vehicle valuation settings updated!');
      setShowConfigModal(false);
    } catch (error) {
      console.error('Failed to update vehicle financial settings:', error);
      toast.error('Failed to save settings. Please try again.');
    } finally {
      setSavingConfig(false);
    }
  };

  // Filter Data
  const filteredMaintenance = useMemo(() => {
    if (selectedVehicleId === 'all') return maintenanceRecords;
    return maintenanceRecords.filter((r) => idsMatch(r.vehicleId, selectedVehicleId));
  }, [maintenanceRecords, selectedVehicleId]);

  const filteredFuel = useMemo(() => {
    if (selectedVehicleId === 'all') return fuelRecords;
    return fuelRecords.filter((r) => idsMatch(r.vehicleId, selectedVehicleId));
  }, [fuelRecords, selectedVehicleId]);

  const filteredParts = useMemo(() => {
    if (selectedVehicleId === 'all') return parts;
    return parts.filter((p) => p.vehicleId && idsMatch(p.vehicleId, selectedVehicleId));
  }, [parts, selectedVehicleId]);

  const filteredDocs = useMemo(() => {
    if (selectedVehicleId === 'all') return documents;
    return documents.filter((d) => idsMatch(d.vehicleId, selectedVehicleId));
  }, [documents, selectedVehicleId]);

  const activeVehiclesList = useMemo(() => {
    if (selectedVehicleId === 'all') return vehicles;
    return selectedVehicle ? [selectedVehicle] : [];
  }, [vehicles, selectedVehicleId, selectedVehicle]);

  // Aggregate Costs Calculation
  const financialSummary = useMemo(() => {
    // 1. Maintenance Total
    const maintenanceCost = filteredMaintenance.reduce((sum, r) => sum + (r.cost || 0), 0);

    // 2. Fuel Total
    const fuelCost = filteredFuel.reduce((sum, r) => sum + (r.totalCost || 0), 0);

    // 3. Parts Total
    const partsCost = filteredParts.reduce((sum, p) => sum + (p.cost || 0) * (p.quantity || 1), 0);

    // 4. Documents Total
    const docsCost = filteredDocs.reduce((sum, d) => sum + (d.cost || 0), 0);

    // 5. Acquisition / Purchase Total
    const acquisitionCost = activeVehiclesList.reduce((sum, v) => sum + (v.purchasePrice || 0), 0);

    // 6. Resale Value Total
    const resaleValue = activeVehiclesList.reduce(
      (sum, v) => sum + (v.estimatedResaleValue || 0),
      0,
    );

    // 7. Monthly Financing Cost (accumulated over ownership months)
    let totalFinancingCost = 0;
    const now = new Date();

    activeVehiclesList.forEach((v) => {
      if (v.monthlyLoanPayment && v.purchaseDate) {
        const start = new Date(v.purchaseDate);
        const months =
          (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
        const effectiveMonths = Math.max(1, months);
        const loanTerm = v.loanTermMonths || effectiveMonths;
        const cappedMonths = v.loanTermMonths
          ? Math.min(effectiveMonths, v.loanTermMonths)
          : effectiveMonths;
        // The vehicle's full purchase price is already counted in `acquisitionCost`.
        // Loan payments repay that same principal PLUS interest, so adding the full
        // payment stream on top of the purchase price would double-count the price.
        // To reflect the true cost of ownership we add ONLY the interest portion of
        // the payments made so far (total payments over the term minus the principal,
        // prorated to the number of months actually elapsed/owned).
        const totalPaymentsOverTerm = v.monthlyLoanPayment * loanTerm;
        const totalInterest = Math.max(0, totalPaymentsOverTerm - (v.purchasePrice ?? 0));
        const interestPerMonth = loanTerm > 0 ? totalInterest / loanTerm : 0;
        totalFinancingCost += interestPerMonth * cappedMonths;
      }
    });

    const totalOperationalCost = maintenanceCost + fuelCost + partsCost + docsCost;
    // TCO = full purchase price (acquisitionCost) + financing INTEREST only
    // (totalFinancingCost, principal excluded to avoid double-counting the price)
    // + operational costs.
    const totalTCO = acquisitionCost + totalFinancingCost + totalOperationalCost;
    const netTCO = Math.max(0, totalTCO - resaleValue);

    // Mileage & Duration logic for Cost per Km / Month
    let totalKmDriven = 0;
    let totalMonthsOwned = 0;

    if (selectedVehicleId === 'all') {
      if (activeVehiclesList.length > 0) {
        const earliestDate = activeVehiclesList.reduce((earliest, v) => {
          const vDate = v.purchaseDate ? new Date(v.purchaseDate) : new Date(v.createdAt);
          return vDate < earliest ? vDate : earliest;
        }, new Date());

        const months =
          (now.getFullYear() - earliestDate.getFullYear()) * 12 +
          (now.getMonth() - earliestDate.getMonth());
        totalMonthsOwned = Math.max(1, months);
      }
      activeVehiclesList.forEach((v) => {
        const currentOdo = v.currentOdometer || 0;
        const purchaseOdo = v.purchaseOdometer || 0;
        totalKmDriven += Math.max(0, currentOdo - purchaseOdo);
      });
    } else {
      activeVehiclesList.forEach((v) => {
        const currentOdo = v.currentOdometer || 0;
        const purchaseOdo = v.purchaseOdometer || 0;
        totalKmDriven += Math.max(0, currentOdo - purchaseOdo);

        const startDate = v.purchaseDate ? new Date(v.purchaseDate) : new Date(v.createdAt);
        const months =
          (now.getFullYear() - startDate.getFullYear()) * 12 +
          (now.getMonth() - startDate.getMonth());
        totalMonthsOwned = Math.max(1, months);
      });
    }

    const displayDistance = toDisplay(totalKmDriven);
    const costPerKm = displayDistance > 0 ? totalOperationalCost / displayDistance : 0;
    const tcoCostPerKm = displayDistance > 0 ? netTCO / displayDistance : 0;
    const costPerMonth = totalMonthsOwned > 0 ? totalTCO / totalMonthsOwned : 0;

    return {
      maintenanceCost,
      fuelCost,
      partsCost,
      docsCost,
      acquisitionCost,
      totalFinancingCost,
      totalOperationalCost,
      resaleValue,
      totalTCO,
      netTCO,
      totalKmDriven,
      totalMonthsOwned,
      costPerKm,
      tcoCostPerKm,
      costPerMonth,
    };
  }, [
    filteredMaintenance,
    filteredFuel,
    filteredParts,
    filteredDocs,
    activeVehiclesList,
    selectedVehicleId,
    toDisplay,
  ]);

  // Donut & Breakdown Data
  const categoriesBreakdown = useMemo<TCOCategoryBreakdown[]>(() => {
    const raw = [
      {
        id: 'acquisition',
        name: 'Vehicle Purchase',
        icon: '🚗',
        cost: financialSummary.acquisitionCost,
        color: '#6366f1', // Indigo
      },
      {
        id: 'fuel',
        name: 'Fuel & Energy',
        icon: '⛽',
        cost: financialSummary.fuelCost,
        color: '#10b981', // Emerald
      },
      {
        id: 'maintenance',
        name: 'Service & Maintenance',
        icon: '🔧',
        cost: financialSummary.maintenanceCost,
        color: '#3b82f6', // Blue
      },
      {
        id: 'documents',
        name: 'Insurance & Documents',
        icon: '📋',
        cost: financialSummary.docsCost,
        color: '#f59e0b', // Amber
      },
      {
        id: 'parts',
        name: 'Parts & Consumables',
        icon: '🔩',
        cost: financialSummary.partsCost,
        color: '#ec4899', // Pink
      },
      {
        id: 'financing',
        name: 'Loan & Financing',
        icon: '💳',
        cost: financialSummary.totalFinancingCost,
        color: '#8b5cf6', // Violet
      },
    ].filter((item) => item.cost > 0);

    const total = financialSummary.totalTCO || 1;
    return raw
      .map((item) => ({
        ...item,
        percentage: (item.cost / total) * 100,
      }))
      .sort((a, b) => b.cost - a.cost);
  }, [financialSummary]);

  // Monthly Spending Trend (Last 6 Months)
  const monthlyTrend = useMemo(() => {
    const monthsData: {
      label: string;
      key: string;
      fuel: number;
      maintenance: number;
      docs: number;
      parts: number;
      total: number;
    }[] = [];
    const today = new Date();

    for (let i = 5; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const label = d.toLocaleString('default', { month: 'short' });
      const year = d.getFullYear().toString().slice(-2);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthsData.push({
        label: `${label} '${year}`,
        key,
        fuel: 0,
        maintenance: 0,
        docs: 0,
        parts: 0,
        total: 0,
      });
    }

    filteredMaintenance.forEach((m) => {
      const d = new Date(m.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const monthObj = monthsData.find((item) => item.key === key);
      if (monthObj && m.cost) {
        monthObj.maintenance += m.cost;
        monthObj.total += m.cost;
      }
    });

    filteredFuel.forEach((f) => {
      const d = new Date(f.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const monthObj = monthsData.find((item) => item.key === key);
      if (monthObj && f.totalCost) {
        monthObj.fuel += f.totalCost;
        monthObj.total += f.totalCost;
      }
    });

    filteredDocs.forEach((doc) => {
      const rawDate = doc.issueDate || doc.createdAt;
      if (rawDate) {
        const d = new Date(rawDate);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const monthObj = monthsData.find((item) => item.key === key);
        if (monthObj && doc.cost) {
          monthObj.docs += doc.cost;
          monthObj.total += doc.cost;
        }
      }
    });

    filteredParts.forEach((part) => {
      const rawDate = part.purchaseDate || part.createdAt;
      if (rawDate) {
        const d = new Date(rawDate);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const monthObj = monthsData.find((item) => item.key === key);
        if (monthObj && part.cost) {
          const cost = part.cost * (part.quantity || 1);
          monthObj.parts += cost;
          monthObj.total += cost;
        }
      }
    });

    const maxMonthly = Math.max(...monthsData.map((m) => m.total), 1);

    return monthsData.map((m) => ({
      ...m,
      heightPercentage: (m.total / maxMonthly) * 100,
    }));
  }, [filteredMaintenance, filteredFuel, filteredDocs, filteredParts]);

  // Pre-computed per-vehicle totals for the garage comparison table
  const perVehicleTotals = useMemo(() => {
    const totals = new Map<
      string,
      { maintenance: number; fuel: number; docs: number; parts: number; operational: number }
    >();
    vehicles.forEach((v) => {
      const vMaintenance = maintenanceRecords
        .filter((r) => idsMatch(r.vehicleId, v.id))
        .reduce((sum, r) => sum + (r.cost || 0), 0);
      const vFuel = fuelRecords
        .filter((r) => idsMatch(r.vehicleId, v.id))
        .reduce((sum, r) => sum + (r.totalCost || 0), 0);
      const vDocs = documents
        .filter((r) => idsMatch(r.vehicleId, v.id))
        .reduce((sum, r) => sum + (r.cost || 0), 0);
      const vParts = parts
        .filter((r) => r.vehicleId && idsMatch(r.vehicleId, v.id))
        .reduce((sum, r) => sum + (r.cost || 0) * (r.quantity || 1), 0);
      totals.set(v.id, {
        maintenance: vMaintenance,
        fuel: vFuel,
        docs: vDocs,
        parts: vParts,
        operational: vMaintenance + vFuel + vDocs + vParts,
      });
    });
    return totals;
  }, [vehicles, maintenanceRecords, fuelRecords, documents, parts]);

  // Export TCO Summary
  const handleExportSummary = () => {
    const textLines = [
      `==========================================`,
      `TOTAL COST OF OWNERSHIP (TCO) REPORT`,
      `Vehicle: ${selectedVehicle ? selectedVehicle.nickname : 'All Garage Vehicles'}`,
      `Generated Date: ${new Date().toLocaleDateString()}`,
      `Currency: ${currency}`,
      `==========================================`,
      `FINANCIAL OVERVIEW:`,
      `Total Cost of Ownership (TCO): ${formatCurrency(financialSummary.totalTCO, currency)}`,
      `Estimated Current Resale Value: ${formatCurrency(financialSummary.resaleValue, currency)}`,
      `Net Ownership Cost: ${formatCurrency(financialSummary.netTCO, currency)}`,
      ``,
      `EXPENSE BREAKDOWN:`,
      `- Vehicle Purchase: ${formatCurrency(financialSummary.acquisitionCost, currency)}`,
      `- Fuel & Energy: ${formatCurrency(financialSummary.fuelCost, currency)}`,
      `- Service & Repairs: ${formatCurrency(financialSummary.maintenanceCost, currency)}`,
      `- Insurance & Documents: ${formatCurrency(financialSummary.docsCost, currency)}`,
      `- Parts & Supplies: ${formatCurrency(financialSummary.partsCost, currency)}`,
      `- Loan & Financing: ${formatCurrency(financialSummary.totalFinancingCost, currency)}`,
      ``,
      `EFFICIENCY METRICS:`,
      `- Total Distance Driven: ${formatDistance(financialSummary.totalKmDriven)}`,
      `- Operational Cost / ${distanceLabel}: ${formatCurrency(financialSummary.costPerKm, currency)} / ${distanceLabel}`,
      `- Net TCO / ${distanceLabel}: ${formatCurrency(financialSummary.tcoCostPerKm, currency)} / ${distanceLabel}`,
      `- Average Monthly TCO: ${formatCurrency(financialSummary.costPerMonth, currency)} / month`,
      `==========================================`,
    ];

    const reportText = textLines.join('\n');
    if (!navigator.clipboard) {
      toast.error('Clipboard not available in this context.');
      return;
    }
    navigator.clipboard
      .writeText(reportText)
      .then(() => toast.success('TCO report copied to clipboard!'))
      .catch(() => toast.error('Failed to copy report.'));
  };

  const isLoading = vehiclesLoading || recordsLoading || fuelLoading || partsLoading || docsLoading;

  if (isLoading) {
    return (
      <div className="tco-page">
        <header className="tco-header">
          <Button type="button" variant="ghost" className="back-btn" onClick={() => onNavigate('dashboard')}>
            ← Back
          </Button>
          <h1>Total Cost of Ownership</h1>
        </header>
        <div className="tco-loading">
          <div className="spinner"></div>
          <p>Calculating Total Cost of Ownership...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="tco-page">
      {/* Header & Controls */}
      <header className="tco-header">
        <Button type="button" variant="ghost" className="back-btn" id="tco-back-btn" onClick={() => onNavigate('dashboard')}>
          ← Back
        </Button>
        <div className="tco-header-titles">
          <h1>Total Cost of Ownership</h1>
          <p className="tco-subtitle">Comprehensive vehicle financial analytics</p>
        </div>
        <Button
          type="button"
          variant="secondary"
          className="btn-secondary btn-icon"
          id="tco-export-btn"
          onClick={handleExportSummary}
          title="Export TCO Report"
        >
          📋 Export
        </Button>
      </header>

      {/* Vehicle Filter & Valuation Quick Config Button */}
      <div className="tco-filter-bar">
        <div className="filter-group">
          <label htmlFor="tco-vehicle-select">Select Vehicle:</label>
          <Select
            id="tco-vehicle-select"
            value={selectedVehicleId}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="vehicle-dropdown"
          >
            <option value="all">🚗 All Vehicles (Garage Summary)</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.nickname} {v.model ? `(${v.model})` : ''}
              </option>
            ))}
          </Select>
        </div>

        <Button
          type="button"
          variant="ghost"
          className="btn-primary-outline config-btn"
          id="tco-config-btn"
          onClick={() => handleOpenConfig()}
        >
          ⚙️ Valuation Settings
        </Button>
      </div>

      {/* Top Financial KPI Metrics */}
      <div className="tco-kpi-grid">
        <div className="tco-kpi-card highlight-card">
          <div className="kpi-icon">💰</div>
          <div className="kpi-content">
            <span className="kpi-label">Total Cost of Ownership</span>
            <span className="kpi-value">{formatCurrency(financialSummary.totalTCO, currency)}</span>
            <span className="kpi-hint">Purchase + Operations + Financing</span>
          </div>
        </div>

        <div className="tco-kpi-card">
          <div className="kpi-icon">📉</div>
          <div className="kpi-content">
            <span className="kpi-label">Net Cost of Ownership</span>
            <span className="kpi-value text-emerald">
              {formatCurrency(financialSummary.netTCO, currency)}
            </span>
            <span className="kpi-hint">
              Less Est. Resale ({formatCurrency(financialSummary.resaleValue, currency)})
            </span>
          </div>
        </div>

        <div className="tco-kpi-card">
          <div className="kpi-icon">🛣️</div>
          <div className="kpi-content">
            <span className="kpi-label">Operational Cost / {distanceLabel}</span>
            <span className="kpi-value text-indigo">
              {formatCurrency(financialSummary.costPerKm, currency)} / {distanceLabel}
            </span>
            <span className="kpi-hint">
              {formatDistance(financialSummary.totalKmDriven)} driven
            </span>
          </div>
        </div>

        <div className="tco-kpi-card">
          <div className="kpi-icon">📅</div>
          <div className="kpi-content">
            <span className="kpi-label">Average Monthly Cost</span>
            <span className="kpi-value text-amber">
              {formatCurrency(financialSummary.costPerMonth, currency)} / mo
            </span>
            <span className="kpi-hint">
              Across {financialSummary.totalMonthsOwned} months ownership
            </span>
          </div>
        </div>
      </div>

      {/* Expense Breakdown & Chart Section */}
      <div className="tco-section-grid">
        {/* Category Breakdown Card */}
        <div className="tco-card">
          <div className="card-header">
            <h2>Expense Breakdown</h2>
            <span className="card-badge">By Category</span>
          </div>

          {categoriesBreakdown.length === 0 ? (
            <div className="tco-empty">
              <p>No expense data recorded yet.</p>
              <Button type="button" variant="ghost" className="btn-link" onClick={() => handleOpenConfig()}>
                Set vehicle purchase price
              </Button>
            </div>
          ) : (
            <div className="breakdown-container">
              {/* Stacked Progress Bar */}
              <div className="tco-stacked-bar">
                {categoriesBreakdown.map((cat) => (
                  <div
                    key={cat.id}
                    className="stacked-bar-segment"
                    style={{
                      width: `${cat.percentage}%`,
                      backgroundColor: cat.color,
                    }}
                    title={`${cat.name}: ${formatCurrency(cat.cost, currency)} (${cat.percentage.toFixed(1)}%)`}
                  />
                ))}
              </div>

              {/* Category Legend List */}
              <div className="category-list">
                {categoriesBreakdown.map((cat) => (
                  <div key={cat.id} className="category-row">
                    <div className="category-meta">
                      <span className="color-dot" style={{ backgroundColor: cat.color }}></span>
                      <span className="cat-icon">{cat.icon}</span>
                      <span className="cat-name">{cat.name}</span>
                    </div>
                    <div className="category-values">
                      <span className="cat-cost">{formatCurrency(cat.cost, currency)}</span>
                      <span className="cat-pct">{cat.percentage.toFixed(1)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Monthly Operational Spend Bar Chart */}
        <div className="tco-card">
          <div className="card-header">
            <h2>Recent Monthly Expenses</h2>
            <span className="card-badge">Last 6 Months</span>
          </div>

          <div className="monthly-chart-container">
            <div className="bars-wrapper">
              {monthlyTrend.map((m) => (
                <div key={m.key} className="bar-column">
                  <div className="bar-value">
                    {m.total > 0 ? formatCurrency(m.total, currency, true) : ''}
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ height: `${m.heightPercentage}%` }}
                      title={`${m.label}: ${formatCurrency(m.total, currency)}`}
                    ></div>
                  </div>
                  <span className="bar-label">{m.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Vehicle Garage Comparison Table (Only when "all" vehicles is selected) */}
      {selectedVehicleId === 'all' && vehicles.length > 1 && (
        <div className="tco-card garage-comparison-card">
          <div className="card-header">
            <h2>Garage Vehicle TCO Comparison</h2>
            <span className="card-badge">{vehicles.length} Vehicles</span>
          </div>

          <div className="comparison-table-wrapper">
            <table className="comparison-table">
              <thead>
                <tr>
                  <th>Vehicle</th>
                  <th>Current Odo</th>
                  <th>Purchase Price</th>
                  <th>Total Spent</th>
                  <th>Cost / {distanceLabel}</th>
                  <th>Est. Resale</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {vehicles.map((v) => {
                  const vTotals = perVehicleTotals.get(v.id);
                  const vTotalOperational = vTotals?.operational ?? 0;
                  const vTotalSpend = (v.purchasePrice || 0) + vTotalOperational;

                  const deltaKm = Math.max(0, (v.currentOdometer || 0) - (v.purchaseOdometer || 0));
                  const deltaDisplay = toDisplay(deltaKm);
                  const vCostPerKm = deltaDisplay > 0 ? vTotalOperational / deltaDisplay : 0;

                  return (
                    <tr key={v.id}>
                      <td className="font-semibold">
                        {v.nickname}
                        {v.model ? <small className="text-muted"> ({v.model})</small> : ''}
                      </td>
                      <td>{formatDistance(v.currentOdometer || 0)}</td>
                      <td>{formatCurrency(v.purchasePrice || 0, currency)}</td>
                      <td className="font-semibold">{formatCurrency(vTotalSpend, currency)}</td>
                      <td>
                        {formatCurrency(vCostPerKm, currency)}/{distanceLabel}
                      </td>
                      <td className="text-emerald">
                        {formatCurrency(v.estimatedResaleValue || 0, currency)}
                      </td>
                      <td>
                        <Button type="button" variant="secondary" size="sm" className="btn-tiny" onClick={() => handleOpenConfig(v)}>
                          ⚙️ Config
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Vehicle Valuation Configuration Modal */}
      {showConfigModal && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowConfigModal(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowConfigModal(false);
          }}
        >
          <div
            className="modal-container tco-config-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="tco-modal-title"
          >
            <header className="modal-header">
              <h2 id="tco-modal-title">Vehicle Valuation & Financing</h2>
              <Button type="button" variant="ghost" size="sm" className="modal-close" onClick={() => setShowConfigModal(false)} aria-label="Close valuation settings">
                ✕
              </Button>
            </header>

            <form onSubmit={handleSaveConfig} className="modal-form">
              <p className="modal-intro">
                Enter acquisition details to calculate true Net Cost of Ownership and cost per
                kilometer.
              </p>

              <FormField id="purchasePrice" label={`Purchase Price (${currency})`} className="form-group">
                <input
                  type="number"
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(e.target.value)}
                  placeholder="e.g. 25000"
                  min="0"
                  step="0.01"
                />
              </FormField>

              <div className="form-row">
                <FormField id="purchaseDate" label="Purchase Date" className="form-group">
                  <input
                    type="date"
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                  />
                </FormField>

                <FormField id="purchaseOdometer" label={`Purchase Odometer (${distanceLabel})`} className="form-group">
                  <input
                    type="number"
                    value={purchaseOdometer}
                    onChange={(e) => setPurchaseOdometer(e.target.value)}
                    placeholder="e.g. 0 or 45000"
                    min="0"
                  />
                </FormField>
              </div>

              <div className="form-row">
                <FormField
                  id="estimatedResaleValue"
                  label={`Current Est. Resale Value (${currency})`}
                  className="form-group"
                >
                  <input
                    type="number"
                    value={estimatedResaleValue}
                    onChange={(e) => setEstimatedResaleValue(e.target.value)}
                    placeholder="e.g. 18000"
                    min="0"
                    step="0.01"
                  />
                </FormField>

                <FormField
                  id="monthlyLoanPayment"
                  label={`Monthly Financing / Loan (${currency})`}
                  className="form-group"
                >
                  <input
                    type="number"
                    value={monthlyLoanPayment}
                    onChange={(e) => setMonthlyLoanPayment(e.target.value)}
                    placeholder="e.g. 350"
                    min="0"
                    step="0.01"
                  />
                </FormField>
              </div>

              <FormField id="loanTermMonths" label="Loan Term (months)" className="form-group">
                <input
                  type="number"
                  value={loanTermMonths}
                  onChange={(e) => setLoanTermMonths(e.target.value)}
                  placeholder="e.g. 36, 48, 60"
                  min="1"
                />
              </FormField>

              <div className="modal-actions">
                <Button
                  type="button"
                  variant="secondary"
                  className="btn-secondary"
                  onClick={() => setShowConfigModal(false)}
                  disabled={savingConfig}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" className="btn-primary" disabled={savingConfig}>
                  {savingConfig ? 'Saving...' : 'Save Financial Settings'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
