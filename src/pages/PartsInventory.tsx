import { FormEvent, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useCurrency } from '../hooks/useCurrency';
import { useParts } from '../hooks/useParts';
import { useVehicles } from '../hooks/useVehicles';
import { formatDateShort } from '../services/maintenance';
import { formatCurrency } from '../utils/formatting';
import {
  filterParts,
  getPartStockStatus,
  getPartVehicleName,
  PartStatusFilter,
  summarizeParts,
} from '../utils/parts';
import { validateCost, validateDate, ValidationError } from '../utils/validation';
import { Page, Part } from '../types';
import '../styles/PartsInventory.css';

interface PartsInventoryProps {
  onNavigate: (page: Page, vehicleId?: string) => void;
}

const todayValue = () => new Date().toISOString().split('T')[0];

const parseQuantity = (value: string, fieldName: string) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100000) {
    throw new ValidationError(`${fieldName} must be a whole number between 0 and 100,000.`);
  }
  return parsed;
};

export default function PartsInventory({ onNavigate }: PartsInventoryProps) {
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { parts, loading: partsLoading, addPart, adjustPartQuantity, deletePart } = useParts();
  const { currency } = useCurrency();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('all');
  const [statusFilter, setStatusFilter] = useState<PartStatusFilter>('all');
  const [formVehicleId, setFormVehicleId] = useState('general');
  const [name, setName] = useState('');
  const [partNumber, setPartNumber] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [minQuantity, setMinQuantity] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [cost, setCost] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const isLoading = vehiclesLoading || partsLoading;
  const visibleParts = useMemo(
    () => filterParts(parts, vehicles, searchQuery, selectedVehicleId, statusFilter),
    [parts, vehicles, searchQuery, selectedVehicleId, statusFilter],
  );
  const summary = useMemo(() => summarizeParts(parts), [parts]);

  const resetForm = () => {
    setName('');
    setPartNumber('');
    setQuantity('1');
    setMinQuantity('');
    setPurchaseDate('');
    setCost('');
    setNotes('');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();

    try {
      setSaving(true);
      const trimmedName = name.trim();
      if (!trimmedName || trimmedName.length > 80) {
        throw new ValidationError('Part name must be between 1 and 80 characters.');
      }

      const parsedMinQuantity = minQuantity.trim()
        ? parseQuantity(minQuantity, 'Minimum quantity')
        : undefined;
      const parsedCost = validateCost(cost);

      await addPart({
        name: trimmedName,
        ...(formVehicleId !== 'general' && { vehicleId: formVehicleId }),
        ...(partNumber.trim() && { partNumber: partNumber.trim() }),
        quantity: parseQuantity(quantity, 'Quantity'),
        ...(parsedMinQuantity !== undefined && { minQuantity: parsedMinQuantity }),
        ...(purchaseDate && { purchaseDate: validateDate(purchaseDate) }),
        ...(parsedCost !== undefined && { cost: parsedCost }),
        ...(notes.trim() && { notes: notes.trim() }),
      });

      resetForm();
      toast.success('Part saved to inventory.');
    } catch (error) {
      if (error instanceof ValidationError) {
        toast.error(error.message);
      } else {
        console.error('Parts inventory save error:', error);
        toast.error('Could not save part.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="parts-page">
      <header className="parts-header">
        <button
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label="Back to dashboard"
        >
          ←
        </button>
        <div>
          <h1>Parts Inventory</h1>
          <p>Track spare parts, consumables, and low stock.</p>
        </div>
      </header>

      {isLoading ? (
        <div className="parts-state">
          <div className="spinner"></div>
          <p>Loading parts inventory...</p>
        </div>
      ) : (
        <main className="parts-content">
          <section className="parts-summary" aria-label="Parts summary">
            <PartStat label="Parts" value={summary.totalParts.toString()} />
            <PartStat label="Units" value={summary.totalUnits.toString()} />
            <PartStat label="Low Stock" value={summary.lowStockCount.toString()} />
            <PartStat label="Value" value={formatCurrency(summary.totalValue, currency, true)} />
          </section>

          <section className="parts-layout">
            <form className="parts-form" onSubmit={handleSubmit}>
              <h2>Add Part</h2>

              <div className="form-group">
                <label htmlFor="part-name">Part Name</label>
                <input
                  id="part-name"
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={80}
                  required
                />
              </div>

              <div className="parts-form-grid">
                <div className="form-group">
                  <label htmlFor="part-vehicle">Vehicle</label>
                  <select
                    id="part-vehicle"
                    value={formVehicleId}
                    onChange={(event) => setFormVehicleId(event.target.value)}
                  >
                    <option value="general">General inventory</option>
                    {vehicles.map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id}>
                        {vehicle.nickname}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="part-number">Part Number</label>
                  <input
                    id="part-number"
                    type="text"
                    value={partNumber}
                    onChange={(event) => setPartNumber(event.target.value)}
                    maxLength={60}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="part-quantity">Quantity</label>
                  <input
                    id="part-quantity"
                    type="number"
                    min="0"
                    max="100000"
                    step="1"
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="part-min-quantity">Low Stock At</label>
                  <input
                    id="part-min-quantity"
                    type="number"
                    min="0"
                    max="100000"
                    step="1"
                    value={minQuantity}
                    onChange={(event) => setMinQuantity(event.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="part-purchase-date">Purchase Date</label>
                  <input
                    id="part-purchase-date"
                    type="date"
                    max={todayValue()}
                    value={purchaseDate}
                    onChange={(event) => setPurchaseDate(event.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="part-cost">Unit Cost</label>
                  <input
                    id="part-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={cost}
                    onChange={(event) => setCost(event.target.value)}
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="part-notes">Notes</label>
                <textarea
                  id="part-notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  maxLength={240}
                />
              </div>

              <button className="btn-primary" type="submit" disabled={saving}>
                {saving ? 'Saving...' : 'Save Part'}
              </button>
            </form>

            <section className="parts-inventory" aria-label="Inventory list">
              <div className="parts-tools" aria-label="Parts filters">
                <div className="parts-search">
                  <span aria-hidden="true">⌕</span>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search parts, numbers, vehicles, or notes"
                    aria-label="Search parts"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear parts search"
                    >
                      ×
                    </button>
                  )}
                </div>

                <select
                  value={selectedVehicleId}
                  onChange={(event) => setSelectedVehicleId(event.target.value)}
                  aria-label="Filter parts by vehicle"
                >
                  <option value="all">All Vehicles</option>
                  <option value="general">General inventory</option>
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.nickname}
                    </option>
                  ))}
                </select>

                <select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as PartStatusFilter)}
                  aria-label="Filter parts by stock status"
                >
                  <option value="all">All Stock</option>
                  <option value="stocked">In Stock</option>
                  <option value="low">Low Stock</option>
                  <option value="out">Out of Stock</option>
                </select>
              </div>

              {parts.length === 0 ? (
                <div className="parts-state compact">
                  <div className="parts-empty-icon">🧩</div>
                  <h2>No parts yet</h2>
                  <p>Add spare parts or supplies to start tracking inventory.</p>
                </div>
              ) : visibleParts.length === 0 ? (
                <div className="parts-state compact">
                  <p>No parts match this view.</p>
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedVehicleId('all');
                      setStatusFilter('all');
                    }}
                  >
                    Clear Filters
                  </button>
                </div>
              ) : (
                <div className="parts-list">
                  {visibleParts.map((part) => (
                    <PartRow
                      key={part.id}
                      part={part}
                      vehicleName={getPartVehicleName(part, vehicles)}
                      currency={currency}
                      onUseOne={() => adjustPartQuantity(part.id, -1)}
                      onDelete={() => deletePart(part.id)}
                    />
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

function PartStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="part-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function PartRow({
  part,
  vehicleName,
  currency,
  onUseOne,
  onDelete,
}: {
  part: Part;
  vehicleName: string;
  currency: string;
  onUseOne: () => void;
  onDelete: () => void;
}) {
  const status = getPartStockStatus(part);
  const statusLabel =
    status === 'out' ? 'Out of stock' : status === 'low' ? 'Low stock' : 'In stock';
  const totalValue = (part.cost ?? 0) * part.quantity;

  return (
    <article className={`part-row ${status}`}>
      <div className="part-row-main">
        <div>
          <h3>{part.name}</h3>
          <p>
            {vehicleName}
            {part.partNumber ? ` · ${part.partNumber}` : ''}
          </p>
          {part.purchaseDate && <p>Purchased {formatDateShort(part.purchaseDate)}</p>}
          {part.notes && <p className="part-notes">{part.notes}</p>}
        </div>
        <span className={`part-status ${status}`}>{statusLabel}</span>
      </div>

      <div className="part-row-metrics">
        <div>
          <span>Quantity</span>
          <strong>{part.quantity}</strong>
        </div>
        <div>
          <span>Low at</span>
          <strong>{part.minQuantity ?? '—'}</strong>
        </div>
        <div>
          <span>Value</span>
          <strong>{formatCurrency(totalValue, currency, true)}</strong>
        </div>
      </div>

      <div className="part-row-actions">
        <button
          type="button"
          className="btn-secondary"
          onClick={onUseOne}
          disabled={part.quantity === 0}
          aria-label={`Use one ${part.name}`}
        >
          Use One
        </button>
        <button
          type="button"
          className="part-delete-btn"
          onClick={onDelete}
          aria-label={`Delete ${part.name}`}
        >
          Delete
        </button>
      </div>
    </article>
  );
}
