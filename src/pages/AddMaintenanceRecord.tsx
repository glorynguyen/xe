import { useState, FormEvent, useEffect, useMemo } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { useMaintenanceForm, type MaintenanceFormInitial } from '../hooks/useMaintenanceForm';
import { SUPPORTED_CURRENCIES } from '../utils/currencies';
import ReceiptPhotoUploader from '../components/ReceiptPhotoUploader';
import ReceiptCapModal from '../components/ReceiptCapModal';
import { idsMatch } from '../utils/id';
import { consumeServiceProviderDraft } from '../utils/serviceProviders';
import { MaintenanceRecord, Page } from '../types';
import '../styles/Form.css';
import { ValidationError } from '../utils/validation';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { calculateAverageWeeklyKm, estimateCurrentOdometer } from '../services/maintenance';

interface AddMaintenanceRecordProps {
  vehicleId: string;
  reminderTypeId?: string;
  fromPage?: Page;
  /** Page to return to after saving or going back (e.g. 'today'). */
  returnTo?: Page;
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

export default function AddMaintenanceRecord({
  vehicleId,
  reminderTypeId: propReminderTypeId,
  fromPage,
  returnTo,
  onNavigate,
}: AddMaintenanceRecordProps) {
  const { addMaintenanceRecord, maintenanceRecords } = useMaintenanceRecords(vehicleId);
  const { maintenanceRecords: allMaintenanceRecords } = useMaintenanceRecords();
  const { vehicles } = useVehicles();
  const { reminderTypes } = useReminderTypes(vehicleId);
  const { currency } = useCurrency();
  const currencySymbol = SUPPORTED_CURRENCIES.find((c) => c.code === currency)?.symbol || '$';

  // Build the initial field values once: consume any provider draft (destructive
  // read) and resolve the starting maintenance type from the prop or localStorage.
  const [initialForm] = useState<MaintenanceFormInitial>(() => {
    const draft = consumeServiceProviderDraft();
    const storedTypeId = localStorage.getItem('selectedReminderTypeId');
    return {
      serviceProviderName: draft?.name,
      serviceProviderPhone: draft?.phone,
      serviceProviderAddress: draft?.address,
      reminderTypeId: propReminderTypeId ? propReminderTypeId.toString() : storedTypeId || '',
    };
  });

  const form = useMaintenanceForm(initialForm);
  const [selectedProviderKey, setSelectedProviderKey] = useState('');
  const { formatDistance, distanceLabel, toStorage, toDisplay } = useFormatDistance();

  const vehicle = vehicles.find((v) => idsMatch(v.id, vehicleId));

  const suggestedOdometer = useMemo(() => {
    if (!vehicle) return null;
    const estimate = estimateCurrentOdometer(
      {
        ...vehicle,
        averageWeeklyKm: vehicle.isAverageWeeklyKmManual
          ? vehicle.averageWeeklyKm
          : calculateAverageWeeklyKm(maintenanceRecords),
      },
      maintenanceRecords,
    );
    return estimate > 0 ? Math.round(toDisplay(estimate)) : null;
  }, [vehicle, maintenanceRecords, toDisplay]);

  const handleBack = () => {
    if (returnTo) {
      onNavigate(returnTo);
    } else {
      onNavigate('vehicle-detail', vehicleId);
    }
  };

  const providerSuggestions = useMemo(() => {
    const recordsNewestFirst = [...allMaintenanceRecords]
      .filter((record) => record.serviceProviderName?.trim())
      .sort((a, b) => {
        const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
        if (dateDiff !== 0) return dateDiff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

    const providers = new Map<
      string,
      {
        key: string;
        name: string;
        phone?: string;
        address?: string;
      }
    >();

    recordsNewestFirst.forEach((record) => {
      const name = record.serviceProviderName?.trim();
      if (!name) return;

      const key = name.toLowerCase();
      const existing = providers.get(key);
      if (!existing) {
        providers.set(key, {
          key,
          name,
          phone: record.serviceProviderPhone,
          address: record.serviceProviderAddress,
        });
        return;
      }

      if (!existing.phone && record.serviceProviderPhone) {
        existing.phone = record.serviceProviderPhone;
      }
      if (!existing.address && record.serviceProviderAddress) {
        existing.address = record.serviceProviderAddress;
      }
    });

    return Array.from(providers.values()).slice(0, 8);
  }, [allMaintenanceRecords]);

  const previousServiceDetails = useMemo(() => {
    if (!form.reminderTypeId) return null;

    const hasReusableDetails = (record: MaintenanceRecord) =>
      record.cost !== undefined ||
      Boolean(record.serviceProviderName) ||
      Boolean(record.serviceProviderPhone) ||
      Boolean(record.serviceProviderAddress);

    return (
      [...maintenanceRecords]
        .filter(
          (record) =>
            idsMatch(record.vehicleId, vehicleId) &&
            idsMatch(record.reminderTypeId, form.reminderTypeId) &&
            hasReusableDetails(record),
        )
        .sort((a, b) => {
          const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
          if (dateDiff !== 0) return dateDiff;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        })[0] ?? null
    );
  }, [maintenanceRecords, form.reminderTypeId, vehicleId]);

  const handleUsePreviousDetails = () => {
    if (!previousServiceDetails) return;

    if (previousServiceDetails.cost !== undefined) {
      form.setCost(previousServiceDetails.cost.toString());
    }
    form.applyProviderDetails({
      name: previousServiceDetails.serviceProviderName,
      phone: previousServiceDetails.serviceProviderPhone,
      address: previousServiceDetails.serviceProviderAddress,
    });
  };

  const handleProviderSuggestionChange = (providerKey: string) => {
    setSelectedProviderKey(providerKey);
    const provider = providerSuggestions.find((item) => item.key === providerKey);
    if (!provider) return;

    form.setServiceProviderName(provider.name);
    form.setServiceProviderPhone(provider.phone || '');
    form.setServiceProviderAddress(provider.address || '');
  };

  useEffect(() => {
    // Clear stored type after initialization
    localStorage.removeItem('selectedReminderTypeId');
  }, []);

  // Set default if empty and types are available
  if (!form.reminderTypeId && reminderTypes.length > 0) {
    form.setReminderTypeId(reminderTypes[0].id);
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    try {
      const validated = form.validate();

      // Check for decreasing odometer
      const maxOdometer = maintenanceRecords.reduce(
        (max, record) => Math.max(max, record.odometer),
        0,
      );
      const odometerKm = Math.round(toStorage(validated.odometer));
      if (odometerKm < maxOdometer) {
        throw new ValidationError(
          `Odometer reading cannot be lower than previous record (${formatDistance(maxOdometer)})`,
        );
      }

      const warrantyOdometerKm =
        validated.warrantyUntilOdometer !== undefined
          ? Math.round(toStorage(validated.warrantyUntilOdometer))
          : undefined;

      form.setLoading(true);
      form.setError(null);

      await addMaintenanceRecord({
        vehicleId,
        ...form.buildPayload(
          { ...validated, odometer: odometerKm, warrantyUntilOdometer: warrantyOdometerKm },
          { currency, receiptPhotos: 'whenPresent' },
        ),
      });

      if (returnTo) {
        onNavigate(returnTo);
      } else if (fromPage === 'add-maintenance-record') {
        onNavigate('dashboard');
      } else {
        onNavigate('vehicle-detail', vehicleId, undefined, validated.reminderTypeId);
      }
    } catch (err) {
      if (err instanceof ValidationError) {
        form.setError(err.message);
      } else {
        form.setError('Failed to add maintenance record. Please try again.');
      }
      console.error(err);
    } finally {
      form.setLoading(false);
    }
  };

  if (!vehicle) {
    return (
      <div className="form-page">
        <p>Vehicle not found</p>
        <button onClick={() => onNavigate('vehicle-detail', vehicleId)}>Back</button>
      </div>
    );
  }

  return (
    <div className="form-page">
      <header className="form-header">
        <button className="back-btn" onClick={handleBack}>
          ← Back
        </button>
        <h1>Add Maintenance Record</h1>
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
            inputMode="numeric"
          />
          {suggestedOdometer !== null && form.odometer !== suggestedOdometer.toString() && (
            <button
              type="button"
              className="odometer-suggestion-chip"
              onClick={() => form.setOdometer(suggestedOdometer.toString())}
            >
              Use estimate: {suggestedOdometer.toLocaleString()} {distanceLabel}
            </button>
          )}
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
              aria-describedby="cost-help"
            />
          </div>
          <small id="cost-help">Enter the total cost of this service</small>
        </div>

        {previousServiceDetails && (
          <div className="quick-fill-panel">
            <div className="quick-fill-copy">
              <strong>Previous details available</strong>
              <span>{previousServiceDetails.serviceProviderName || 'Last matching service'}</span>
            </div>
            <button
              type="button"
              className="btn-secondary quick-fill-btn"
              onClick={handleUsePreviousDetails}
            >
              Use previous details
            </button>
          </div>
        )}

        <div className="form-section">
          <h2>Service Provider</h2>
          {providerSuggestions.length > 0 && (
            <div className="form-group provider-suggestion-group">
              <label htmlFor="known-provider">Known Providers</label>
              <select
                id="known-provider"
                value={selectedProviderKey}
                onChange={(e) => handleProviderSuggestionChange(e.target.value)}
              >
                <option value="">Select a previous provider...</option>
                {providerSuggestions.map((provider) => (
                  <option key={provider.key} value={provider.key}>
                    {provider.name}
                  </option>
                ))}
              </select>
              <small>Choose a previous workshop to fill contact details.</small>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="service-provider-name">Workshop or Provider (optional)</label>
            <input
              type="text"
              id="service-provider-name"
              value={form.serviceProviderName}
              onChange={(e) => {
                form.setServiceProviderName(e.target.value);
                setSelectedProviderKey('');
              }}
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
              onChange={(e) => {
                form.setServiceProviderPhone(e.target.value);
                setSelectedProviderKey('');
              }}
              placeholder="e.g., +84 90 123 4567"
              maxLength={40}
            />
          </div>

          <div className="form-group">
            <label htmlFor="service-provider-address">Provider Address (optional)</label>
            <textarea
              id="service-provider-address"
              value={form.serviceProviderAddress}
              onChange={(e) => {
                form.setServiceProviderAddress(e.target.value);
                setSelectedProviderKey('');
              }}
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
            {form.loading ? 'Saving...' : 'Save Record'}
          </button>
        </div>
      </form>
    </div>
  );
}
