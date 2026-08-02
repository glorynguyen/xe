import { useState, FormEvent, useMemo } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { useMaintenanceForm } from '../hooks/useMaintenanceForm';
import { SUPPORTED_CURRENCIES } from '../utils/currencies';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import ReceiptPhotoUploader from '../components/ReceiptPhotoUploader';
import ReceiptCapModal from '../components/ReceiptCapModal';
import '../styles/Form.css';
import { ValidationError } from '../utils/validation';
import { useFormatDistance } from '../hooks/useFormatDistance';

interface EditMaintenanceRecordProps {
  vehicleId: string;
  oilChangeId: string; // Keeping prop name for compatibility, but it's recordId
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

export default function EditMaintenanceRecord({
  vehicleId,
  oilChangeId: recordId,
  onNavigate,
}: EditMaintenanceRecordProps) {
  const { maintenanceRecords, updateMaintenanceRecord } = useMaintenanceRecords(vehicleId);
  const { vehicles } = useVehicles();
  const { reminderTypes } = useReminderTypes(vehicleId);
  const { currency } = useCurrency();
  const { distanceLabel, toDisplay, toStorage } = useFormatDistance();
  const currencySymbol = SUPPORTED_CURRENCIES.find((c) => c.code === currency)?.symbol || '$';

  const currentRecord = useMemo(
    () => maintenanceRecords.find((r) => idsMatch(r.id, recordId)),
    [maintenanceRecords, recordId],
  );

  // Start empty (no default date) and populate from the record once it loads.
  const form = useMaintenanceForm({ date: '' });

  // Sync local state from the record on mount and if it changes after load.
  const [prevRecordId, setPrevRecordId] = useState<string | null>(null);
  const [initialOdometerDisplay, setInitialOdometerDisplay] = useState('');
  const [initialWarrantyOdometerDisplay, setInitialWarrantyOdometerDisplay] = useState('');
  if (currentRecord && (!prevRecordId || !idsMatch(currentRecord.id, prevRecordId))) {
    setPrevRecordId(currentRecord.id.toString());
    form.applyRecord(currentRecord);
    const odometerDisplay = Math.round(toDisplay(currentRecord.odometer)).toString();
    form.setOdometer(odometerDisplay);
    setInitialOdometerDisplay(odometerDisplay);
    if (currentRecord.warrantyUntilOdometer) {
      const warrantyDisplay = Math.round(toDisplay(currentRecord.warrantyUntilOdometer)).toString();
      form.setWarrantyUntilOdometer(warrantyDisplay);
      setInitialWarrantyOdometerDisplay(warrantyDisplay);
    }
  }

  const vehicle = vehicles.find((v) => idsMatch(v.id, vehicleId));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    try {
      const validated = form.validate();
      // Skip re-conversion when the displayed value is unchanged to avoid rounding drift
      const odometerKm =
        form.odometer === initialOdometerDisplay && currentRecord
          ? currentRecord.odometer
          : Math.round(toStorage(validated.odometer));

      const warrantyOdometerKm =
        validated.warrantyUntilOdometer !== undefined
          ? form.warrantyUntilOdometer === initialWarrantyOdometerDisplay &&
            currentRecord?.warrantyUntilOdometer
            ? currentRecord.warrantyUntilOdometer
            : Math.round(toStorage(validated.warrantyUntilOdometer))
          : undefined;

      form.setLoading(true);
      form.setError(null);

      await updateMaintenanceRecord(
        recordId,
        form.buildPayload(
          { ...validated, odometer: odometerKm, warrantyUntilOdometer: warrantyOdometerKm },
          {
            currency: currentRecord?.currency || currency,
            receiptPhotos: 'always',
          },
        ),
      );

      onNavigate('vehicle-detail', vehicleId, undefined, validated.reminderTypeId);
    } catch (err) {
      if (err instanceof ValidationError) {
        form.setError(err.message);
      } else {
        form.setError('Failed to update maintenance record. Please try again.');
      }
      console.error(err);
    } finally {
      form.setLoading(false);
    }
  };

  if (!vehicle || !currentRecord) {
    return (
      <div className="form-page">
        <p>Loading data...</p>
        <button onClick={() => onNavigate('vehicle-detail', vehicleId)}>Back</button>
      </div>
    );
  }

  return (
    <div className="form-page">
      <header className="form-header">
        <button className="back-btn" onClick={() => onNavigate('vehicle-detail', vehicleId)}>
          ← Back
        </button>
        <h1>Edit Maintenance Record</h1>
        <p className="subtitle">for {vehicle.nickname}</p>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
        <div className="form-group">
          <label htmlFor="type">
            Maintenance Type <span className="required">*</span>
          </label>
          <select
            id="type"
            value={form.reminderTypeId}
            onChange={(e) => form.setReminderTypeId(e.target.value)}
            required
            className="form-select"
          >
            {reminderTypes.map((type) => (
              <option key={type.id} value={type.id}>
                {type.icon} {type.name}
              </option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label htmlFor="date">
            Date <span className="required">*</span>
          </label>
          <input
            type="date"
            id="date"
            value={form.date}
            onChange={(e) => form.setDate(e.target.value)}
            max={new Date().toISOString().split('T')[0]}
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="odometer">
            Odometer Reading ({distanceLabel}) <span className="required">*</span>
          </label>
          <input
            type="number"
            id="odometer"
            value={form.odometer}
            onChange={(e) => form.setOdometer(e.target.value)}
            placeholder="e.g., 15000"
            required
            min="0"
            step="1"
          />
          <small>
            Enter the current odometer reading in {distanceLabel === 'km' ? 'kilometers' : 'miles'}
          </small>
        </div>

        <div className="form-group">
          <label htmlFor="cost">Service Cost (optional)</label>
          <div className="input-with-prefix">
            <span className="input-prefix">{currencySymbol}</span>
            <input
              type="number"
              id="cost"
              value={form.cost}
              onChange={(e) => form.setCost(e.target.value)}
              placeholder="0.00"
              min="0"
              step="0.01"
            />
          </div>
          <small>Enter the total cost of this service</small>
        </div>

        <div className="form-section">
          <h2>Service Provider</h2>
          <div className="form-group">
            <label htmlFor="service-provider-name">Workshop or Provider (optional)</label>
            <input
              type="text"
              id="service-provider-name"
              value={form.serviceProviderName}
              onChange={(e) => form.setServiceProviderName(e.target.value)}
              placeholder="e.g., Honda Service Center"
              maxLength={80}
            />
          </div>

          <div className="form-group">
            <label htmlFor="service-provider-phone">Provider Phone (optional)</label>
            <input
              type="tel"
              id="service-provider-phone"
              value={form.serviceProviderPhone}
              onChange={(e) => form.setServiceProviderPhone(e.target.value)}
              placeholder="e.g., +84 90 123 4567"
              maxLength={40}
            />
          </div>

          <div className="form-group">
            <label htmlFor="service-provider-address">Provider Address (optional)</label>
            <textarea
              id="service-provider-address"
              value={form.serviceProviderAddress}
              onChange={(e) => form.setServiceProviderAddress(e.target.value)}
              placeholder="e.g., 123 Nguyen Trai, District 1"
              rows={2}
              maxLength={200}
            />
          </div>
        </div>

        <div className="form-section">
          <h2>Warranty</h2>
          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="warranty-date">Warranty Until Date (optional)</label>
              <input
                type="date"
                id="warranty-date"
                value={form.warrantyUntilDate}
                onChange={(e) => form.setWarrantyUntilDate(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label htmlFor="warranty-odometer">
                Warranty Until Odometer ({distanceLabel}) (optional)
              </label>
              <input
                type="number"
                id="warranty-odometer"
                value={form.warrantyUntilOdometer}
                onChange={(e) => form.setWarrantyUntilOdometer(e.target.value)}
                placeholder="e.g., 30000"
                min="0"
                step="1"
              />
            </div>
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="notes">Notes (optional)</label>
          <textarea
            id="notes"
            value={form.notes}
            onChange={(e) => form.setNotes(e.target.value)}
            placeholder="e.g., Changed oil filter, used synthetic oil"
            rows={4}
            maxLength={500}
          />
          <small>{form.notes.length}/500 characters</small>
        </div>

        <div className="form-group">
          <label>Receipt Photos (optional)</label>
          <ReceiptPhotoUploader
            vehicleId={vehicleId}
            photos={form.receiptPhotos}
            onChange={form.setReceiptPhotos}
            onCapHit={form.setCapReason}
            disabled={form.loading}
          />
        </div>

        {form.capReason && (
          <ReceiptCapModal reason={form.capReason} onClose={() => form.setCapReason(null)} />
        )}

        {form.error && <p className="error-message">{form.error}</p>}

        <div className="form-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onNavigate('vehicle-detail', vehicleId)}
            disabled={form.loading}
          >
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={form.loading}>
            {form.loading ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
