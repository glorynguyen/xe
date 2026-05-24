import { useState, FormEvent, useEffect, useMemo } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { SUPPORTED_CURRENCIES } from '../utils/currencies';
import ReceiptPhotoUploader from '../components/ReceiptPhotoUploader';
import ReceiptCapModal from '../components/ReceiptCapModal';
import { idsMatch } from '../utils/id';
import { consumeServiceProviderDraft } from '../utils/serviceProviders';
import { MaintenanceRecord, ReceiptPhotoRef, Page } from '../types';
import '../styles/Form.css';
import { validateDate, validateOdometer, validateCost, validateOptionalDate, validateOptionalOdometer, ValidationError } from '../utils/validation';

interface AddMaintenanceRecordProps {
    vehicleId: string;
    reminderTypeId?: string;
    fromPage?: Page;
    onNavigate: (page: Page, vehicleId?: string, oilChangeId?: string, reminderTypeId?: string) => void;
}

export default function AddMaintenanceRecord({ vehicleId, reminderTypeId: propReminderTypeId, fromPage, onNavigate }: AddMaintenanceRecordProps) {
    const { addMaintenanceRecord, maintenanceRecords } = useMaintenanceRecords(vehicleId);
    const { maintenanceRecords: allMaintenanceRecords } = useMaintenanceRecords();
    const { vehicles } = useVehicles();
    const { reminderTypes } = useReminderTypes(vehicleId);
    const { currency } = useCurrency();
    const currencySymbol = SUPPORTED_CURRENCIES.find(c => c.code === currency)?.symbol || '$';

    const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
    const [odometer, setOdometer] = useState('');
    const [cost, setCost] = useState('');
    const [initialProviderDraft] = useState(() => consumeServiceProviderDraft());
    const [serviceProviderName, setServiceProviderName] = useState(initialProviderDraft?.name ?? '');
    const [serviceProviderPhone, setServiceProviderPhone] = useState(initialProviderDraft?.phone ?? '');
    const [serviceProviderAddress, setServiceProviderAddress] = useState(initialProviderDraft?.address ?? '');
    const [warrantyUntilDate, setWarrantyUntilDate] = useState('');
    const [warrantyUntilOdometer, setWarrantyUntilOdometer] = useState('');
    const [notes, setNotes] = useState('');
    const [reminderTypeId, setReminderTypeId] = useState(() => {
        const stored = localStorage.getItem('selectedReminderTypeId');
        if (propReminderTypeId) return propReminderTypeId.toString();
        return stored || '';
    });
    const [receiptPhotos, setReceiptPhotos] = useState<ReceiptPhotoRef[]>([]);
    const [capReason, setCapReason] = useState<'vehicle-cap' | 'total-cap' | null>(null);
    const [selectedProviderKey, setSelectedProviderKey] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const vehicle = vehicles.find(v => idsMatch(v.id, vehicleId));

    const providerSuggestions = useMemo(() => {
        const recordsNewestFirst = [...allMaintenanceRecords]
            .filter(record => record.serviceProviderName?.trim())
            .sort((a, b) => {
                const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
                if (dateDiff !== 0) return dateDiff;
                return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
            });

        const providers = new Map<string, {
            key: string;
            name: string;
            phone?: string;
            address?: string;
        }>();

        recordsNewestFirst.forEach(record => {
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
        if (!reminderTypeId) return null;

        const hasReusableDetails = (record: MaintenanceRecord) =>
            record.cost !== undefined ||
            Boolean(record.serviceProviderName) ||
            Boolean(record.serviceProviderPhone) ||
            Boolean(record.serviceProviderAddress);

        return [...maintenanceRecords]
            .filter(record =>
                idsMatch(record.vehicleId, vehicleId) &&
                idsMatch(record.reminderTypeId, reminderTypeId) &&
                hasReusableDetails(record)
            )
            .sort((a, b) => {
                const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
                if (dateDiff !== 0) return dateDiff;
                return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
            })[0] ?? null;
    }, [maintenanceRecords, reminderTypeId, vehicleId]);

    const handleUsePreviousDetails = () => {
        if (!previousServiceDetails) return;

        if (previousServiceDetails.cost !== undefined) {
            setCost(previousServiceDetails.cost.toString());
        }
        if (previousServiceDetails.serviceProviderName) {
            setServiceProviderName(previousServiceDetails.serviceProviderName);
        }
        if (previousServiceDetails.serviceProviderPhone) {
            setServiceProviderPhone(previousServiceDetails.serviceProviderPhone);
        }
        if (previousServiceDetails.serviceProviderAddress) {
            setServiceProviderAddress(previousServiceDetails.serviceProviderAddress);
        }
    };

    const handleProviderSuggestionChange = (providerKey: string) => {
        setSelectedProviderKey(providerKey);
        const provider = providerSuggestions.find(item => item.key === providerKey);
        if (!provider) return;

        setServiceProviderName(provider.name);
        setServiceProviderPhone(provider.phone || '');
        setServiceProviderAddress(provider.address || '');
    };

    useEffect(() => {
        // Clear stored type after initialization
        localStorage.removeItem('selectedReminderTypeId');
    }, []);

    // Set default if empty and types are available
    if (!reminderTypeId && reminderTypes.length > 0) {
        setReminderTypeId(reminderTypes[0].id);
    }

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();

        try {
            const odometerValue = validateOdometer(odometer);
            const dateValue = validateDate(date);
            const costValue = validateCost(cost);
            const warrantyDateValue = validateOptionalDate(warrantyUntilDate);
            const warrantyOdometerValue = validateOptionalOdometer(warrantyUntilOdometer, 'warranty odometer');

            // Check for decreasing odometer
            const maxOdometer = maintenanceRecords.reduce((max, record) => Math.max(max, record.odometer), 0);
            if (odometerValue < maxOdometer) {
                throw new ValidationError(`Odometer reading cannot be lower than previous record (${maxOdometer} km)`);
            }

            if (!reminderTypeId) {
                throw new ValidationError('Please select a maintenance type');
            }

            setLoading(true);
            setError(null);

            await addMaintenanceRecord({
                vehicleId,
                reminderTypeId,
                date: dateValue,
                odometer: odometerValue,
                ...(costValue !== undefined && { cost: costValue, currency }),
                serviceProviderName: serviceProviderName.trim() || undefined,
                serviceProviderPhone: serviceProviderPhone.trim() || undefined,
                serviceProviderAddress: serviceProviderAddress.trim() || undefined,
                warrantyUntilDate: warrantyDateValue,
                warrantyUntilOdometer: warrantyOdometerValue,
                ...(receiptPhotos.length > 0 && { receiptPhotos }),
                notes: notes.trim() || undefined
            });

            if (fromPage === 'add-maintenance-record') {
                onNavigate('dashboard');
            } else {
                onNavigate('vehicle-detail', vehicleId, undefined, reminderTypeId);
            }
        } catch (err) {
            if (err instanceof ValidationError) {
                setError(err.message);
            } else {
                setError('Failed to add maintenance record. Please try again.');
            }
            console.error(err);
        } finally {
            setLoading(false);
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
                <button
                    className="back-btn"
                    onClick={() => onNavigate('vehicle-detail', vehicleId)}
                >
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
                        value={reminderTypeId}
                        onChange={(e) => setReminderTypeId(e.target.value)}
                        required
                        className="form-select"
                    >
                        {reminderTypes.map(type => (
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
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        max={new Date().toISOString().split('T')[0]}
                        required
                    />
                </div>

                <div className="form-group">
                    <label htmlFor="odometer">
                        Odometer Reading (km) <span className="required">*</span>
                    </label>
                    <input
                        type="number"
                        id="odometer"
                        value={odometer}
                        onChange={(e) => setOdometer(e.target.value)}
                        placeholder="e.g., 15000"
                        required
                        min="0"
                        step="1"
                    />
                    <small>Enter the current odometer reading in kilometers</small>
                </div>

                <div className="form-group">
                    <label htmlFor="cost">Service Cost (optional)</label>
                    <div className="input-with-prefix">
                        <span className="input-prefix">{currencySymbol}</span>
                        <input
                            type="number"
                            id="cost"
                            value={cost}
                            onChange={(e) => setCost(e.target.value)}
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
                            <span>
                                {previousServiceDetails.serviceProviderName || 'Last matching service'}
                            </span>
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
                                {providerSuggestions.map(provider => (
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
                            value={serviceProviderName}
                            onChange={(e) => {
                                setServiceProviderName(e.target.value);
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
                            value={serviceProviderPhone}
                            onChange={(e) => {
                                setServiceProviderPhone(e.target.value);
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
                            value={serviceProviderAddress}
                            onChange={(e) => {
                                setServiceProviderAddress(e.target.value);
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
                                value={warrantyUntilDate}
                                onChange={(e) => setWarrantyUntilDate(e.target.value)}
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="warranty-odometer">Warranty Until Odometer (optional)</label>
                            <input
                                type="number"
                                id="warranty-odometer"
                                value={warrantyUntilOdometer}
                                onChange={(e) => setWarrantyUntilOdometer(e.target.value)}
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
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="e.g., Changed oil filter, used synthetic oil"
                        rows={4}
                        maxLength={500}
                    />
                    <small>{notes.length}/500 characters</small>
                </div>

                <div className="form-group">
                    <label>Receipt Photos (optional)</label>
                    <ReceiptPhotoUploader
                        vehicleId={vehicleId}
                        photos={receiptPhotos}
                        onChange={setReceiptPhotos}
                        onCapHit={setCapReason}
                        disabled={loading}
                    />
                </div>

                {capReason && (
                    <ReceiptCapModal reason={capReason} onClose={() => setCapReason(null)} />
                )}

                {error && <p className="error-message">{error}</p>}

                <div className="form-actions">
                    <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => onNavigate('vehicle-detail', vehicleId)}
                        disabled={loading}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        className="btn-primary"
                        disabled={loading}
                    >
                        {loading ? 'Saving...' : 'Save Record'}
                    </button>
                </div>
            </form>
        </div>
    );
}
