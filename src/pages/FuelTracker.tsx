import { FormEvent, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useCurrency } from '../hooks/useCurrency';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useVehicles } from '../hooks/useVehicles';
import { formatDateShort } from '../services/maintenance';
import { buildFuelEntries, summarizeFuelRecords } from '../utils/fuel';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { formatCurrency } from '../utils/formatting';
import { validateCost, validateDate, validateOdometer, ValidationError } from '../utils/validation';
import { Page } from '../types';
import '../styles/FuelTracker.css';

interface FuelTrackerProps {
  onNavigate: (page: Page, vehicleId?: string) => void;
  /** Pre-select this vehicle in the fill-up form (e.g. from the quick-log sheet). */
  initialVehicleId?: string;
}

const todayValue = () => new Date().toISOString().split('T')[0];

export default function FuelTracker({ onNavigate, initialVehicleId }: FuelTrackerProps) {
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { fuelRecords, loading: fuelLoading, addFuelRecord, deleteFuelRecord } = useFuelRecords();
  const { currency } = useCurrency();
  const { formatDistance, formatEfficiency } = useFormatDistance();
  const [selectedVehicleId, setSelectedVehicleId] = useState('all');
  const [formVehicleId, setFormVehicleId] = useState(initialVehicleId ?? '');
  const [date, setDate] = useState(todayValue);
  const [odometer, setOdometer] = useState('');
  const [liters, setLiters] = useState('');
  const [totalCost, setTotalCost] = useState('');
  const [fullTank, setFullTank] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const isLoading = vehiclesLoading || fuelLoading;
  const effectiveFormVehicleId = formVehicleId || vehicles[0]?.id || '';

  const visibleRecords = useMemo(() => {
    if (selectedVehicleId === 'all') return fuelRecords;
    return fuelRecords.filter((record) => record.vehicleId === selectedVehicleId);
  }, [fuelRecords, selectedVehicleId]);

  const summary = useMemo(() => summarizeFuelRecords(visibleRecords), [visibleRecords]);
  const entries = useMemo(() => buildFuelEntries(visibleRecords).reverse(), [visibleRecords]);

  const vehicleName = (vehicleId: string) =>
    vehicles.find((vehicle) => vehicle.id === vehicleId)?.nickname ?? 'Unknown vehicle';

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!effectiveFormVehicleId) {
      toast.error('Add a vehicle before logging fuel.');
      return;
    }

    try {
      setSaving(true);
      const litersValue = Number(liters);
      if (!Number.isFinite(litersValue) || litersValue <= 0 || litersValue > 10000) {
        throw new ValidationError('Please enter a valid fuel amount.');
      }

      await addFuelRecord({
        vehicleId: effectiveFormVehicleId,
        date: validateDate(date),
        odometer: validateOdometer(odometer),
        liters: litersValue,
        ...(validateCost(totalCost) !== undefined && { totalCost: validateCost(totalCost) }),
        fullTank,
        ...(notes.trim() && { notes: notes.trim() }),
      });

      setOdometer('');
      setLiters('');
      setTotalCost('');
      setNotes('');
      setFullTank(true);
      toast.success('Fuel fill-up saved.');
    } catch (error) {
      if (error instanceof ValidationError) {
        toast.error(error.message);
      } else {
        console.error('Fuel record save error:', error);
        toast.error('Could not save fuel fill-up.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fuel-tracker-page">
      <header className="fuel-header">
        <button
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label="Back to dashboard"
        >
          ←
        </button>
        <div>
          <h1>Fuel Tracker</h1>
          <p>Log fill-ups and watch efficiency across vehicles.</p>
        </div>
        <select
          value={selectedVehicleId}
          onChange={(event) => setSelectedVehicleId(event.target.value)}
          aria-label="Filter fuel records by vehicle"
        >
          <option value="all">All Vehicles</option>
          {vehicles.map((vehicle) => (
            <option key={vehicle.id} value={vehicle.id}>
              {vehicle.nickname}
            </option>
          ))}
        </select>
      </header>

      {isLoading ? (
        <div className="fuel-state">
          <div className="spinner"></div>
          <p>Loading fuel records...</p>
        </div>
      ) : vehicles.length === 0 ? (
        <div className="fuel-state">
          <div className="fuel-empty-icon">⛽</div>
          <h2>No vehicles yet</h2>
          <p>Add a vehicle before recording fuel fill-ups.</p>
          <button className="btn-primary" onClick={() => onNavigate('add-vehicle')}>
            Add Vehicle
          </button>
        </div>
      ) : (
        <main className="fuel-content">
          <section className="fuel-summary" aria-label="Fuel summary">
            <FuelStat label="Fill-ups" value={summary.fillUpCount.toString()} />
            <FuelStat label="Fuel Used" value={`${summary.totalLiters.toFixed(1)} L`} />
            <FuelStat label="Average" value={formatEfficiency(summary.averageKmPerLiter)} />
            <FuelStat label="Spend" value={formatCurrency(summary.totalCost, currency, true)} />
          </section>

          <section className="fuel-layout">
            <form className="fuel-form" onSubmit={handleSubmit}>
              <h2>Log Fill-up</h2>
              <div className="form-group">
                <label htmlFor="fuel-vehicle">Vehicle</label>
                <select
                  id="fuel-vehicle"
                  value={effectiveFormVehicleId}
                  onChange={(event) => setFormVehicleId(event.target.value)}
                >
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.nickname}
                    </option>
                  ))}
                </select>
              </div>

              <div className="fuel-form-grid">
                <div className="form-group">
                  <label htmlFor="fuel-date">Date</label>
                  <input
                    id="fuel-date"
                    type="date"
                    max={todayValue()}
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="fuel-odometer">Odometer</label>
                  <input
                    id="fuel-odometer"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="10000000"
                    value={odometer}
                    onChange={(event) => setOdometer(event.target.value)}
                    required
                    autoFocus={Boolean(initialVehicleId)}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="fuel-liters">Liters</label>
                  <input
                    id="fuel-liters"
                    type="number"
                    min="0.1"
                    step="0.1"
                    value={liters}
                    onChange={(event) => setLiters(event.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="fuel-cost">Total Cost</label>
                  <input
                    id="fuel-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={totalCost}
                    onChange={(event) => setTotalCost(event.target.value)}
                  />
                </div>
              </div>

              <label className="fuel-checkbox">
                <input
                  type="checkbox"
                  checked={fullTank}
                  onChange={(event) => setFullTank(event.target.checked)}
                />
                Full tank
              </label>

              <div className="form-group">
                <label htmlFor="fuel-notes">Notes</label>
                <textarea
                  id="fuel-notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  maxLength={240}
                />
              </div>

              <button className="btn-primary" type="submit" disabled={saving}>
                {saving ? 'Saving...' : 'Save Fill-up'}
              </button>
            </form>

            <section className="fuel-history" aria-label="Fuel history">
              <div className="fuel-history-header">
                <h2>Fuel History</h2>
                {summary.lastOdometer !== undefined && (
                  <span>{formatDistance(summary.lastOdometer)}</span>
                )}
              </div>

              {entries.length === 0 ? (
                <div className="fuel-empty-list">
                  <p>No fuel records match this view.</p>
                </div>
              ) : (
                <div className="fuel-record-list">
                  {entries.map((entry) => (
                    <article key={entry.id} className="fuel-record-row">
                      <div>
                        <h3>{vehicleName(entry.vehicleId)}</h3>
                        <p>
                          {formatDateShort(entry.date)} · {formatDistance(entry.odometer)}
                        </p>
                        {entry.notes && <p className="fuel-notes">{entry.notes}</p>}
                      </div>
                      <div className="fuel-record-metrics">
                        <strong>{entry.liters.toFixed(1)} L</strong>
                        <span>
                          {entry.totalCost !== undefined
                            ? formatCurrency(entry.totalCost, currency)
                            : 'No cost'}
                        </span>
                        <span>{formatEfficiency(entry.kmPerLiter)}</span>
                      </div>
                      <button
                        type="button"
                        className="fuel-delete-btn"
                        onClick={() => deleteFuelRecord(entry.id)}
                        aria-label={`Delete fuel record for ${vehicleName(entry.vehicleId)} on ${formatDateShort(entry.date)}`}
                      >
                        Delete
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </section>
        </main>
      )}
    </div>
  );
}

function FuelStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="fuel-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
