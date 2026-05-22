import { useState, FormEvent, useEffect } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { SUPPORTED_CURRENCIES } from '../utils/currencies';
import ReceiptPhotoUploader from '../components/ReceiptPhotoUploader';
import ReceiptCapModal from '../components/ReceiptCapModal';
import { idsMatch } from '../utils/id';
import { ReceiptPhotoRef, Page } from '../types';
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
    const { vehicles } = useVehicles();
    const { reminderTypes } = useReminderTypes(vehicleId);
    const { currency } = useCurrency();
    const currencySymbol = SUPPORTED_CURRENCIES.find(c => c.code === currency)?.symbol || '$';

    const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
    const [odometer, setOdometer] = useState('');
    const [cost, setCost] = useState('');
    const [serviceProviderName, setServiceProviderName] = useState('');
    const [serviceProviderPhone, setServiceProviderPhone] = useState('');
    const [serviceProviderAddress, setServiceProviderAddress] = useState('');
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
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const vehicle = vehicles.find(v => idsMatch(v.id, vehicleId));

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

                <div className="form-section">
                    <h2>Service Provider</h2>
                    <div className="form-group">
                        <label htmlFor="service-provider-name">Workshop or Provider (optional)</label>
                        <input
                            type="text"
                            id="service-provider-name"
                            value={serviceProviderName}
                            onChange={(e) => setServiceProviderName(e.target.value)}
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
                            onChange={(e) => setServiceProviderPhone(e.target.value)}
                            placeholder="e.g., +84 90 123 4567"
                            maxLength={40}
                        />
                    </div>

                    <div className="form-group">
                        <label htmlFor="service-provider-address">Provider Address (optional)</label>
                        <textarea
                            id="service-provider-address"
                            value={serviceProviderAddress}
                            onChange={(e) => setServiceProviderAddress(e.target.value)}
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
