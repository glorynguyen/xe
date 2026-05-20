import { useState, FormEvent, useMemo } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { SUPPORTED_CURRENCIES } from '../utils/currencies';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import ReceiptPhotoUploader from '../components/ReceiptPhotoUploader';
import ReceiptCapModal from '../components/ReceiptCapModal';
import '../styles/Form.css';
import { validateDate, validateOdometer, validateCost, ValidationError } from '../utils/validation';

interface EditMaintenanceRecordProps {
    vehicleId: string;
    oilChangeId: string; // Keeping prop name for compatibility, but it's recordId
    onNavigate: (page: Page, vehicleId?: string, oilChangeId?: string, reminderTypeId?: string) => void;
}

// Helper to format date for input[type=date]
const formatDateForInput = (date: Date) => {
    return date.toISOString().split('T')[0];
};

export default function EditMaintenanceRecord({ vehicleId, oilChangeId: recordId, onNavigate }: EditMaintenanceRecordProps) {
    const { maintenanceRecords, updateMaintenanceRecord } = useMaintenanceRecords(vehicleId);
    const { vehicles } = useVehicles();
    const { reminderTypes } = useReminderTypes(vehicleId);
    const { currency } = useCurrency();
    const currencySymbol = SUPPORTED_CURRENCIES.find(c => c.code === currency)?.symbol || '$';

    const currentRecord = useMemo(() => maintenanceRecords.find(r => idsMatch(r.id, recordId)), [maintenanceRecords, recordId]);

    const [date, setDate] = useState(() => currentRecord ? formatDateForInput(currentRecord.date) : '');
    const [odometer, setOdometer] = useState(() => currentRecord?.odometer.toString() || '');
    const [cost, setCost] = useState(() => currentRecord?.cost?.toString() || '');
    const [notes, setNotes] = useState(() => currentRecord?.notes || '');
    const [reminderTypeId, setReminderTypeId] = useState(() => currentRecord?.reminderTypeId || '');
    const [receiptPhotos, setReceiptPhotos] = useState(() => currentRecord?.receiptPhotos ?? []);
    const [capReason, setCapReason] = useState<'vehicle-cap' | 'total-cap' | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Sync local state if currentRecord changes after mount (e.g. data loads)
    const [prevRecordId, setPrevRecordId] = useState<string | null>(null);
    if (currentRecord && (!prevRecordId || !idsMatch(currentRecord.id, prevRecordId))) {
        setPrevRecordId(currentRecord.id.toString());
        setDate(formatDateForInput(currentRecord.date));
        setOdometer(currentRecord.odometer.toString());
        setCost(currentRecord.cost?.toString() || '');
        setNotes(currentRecord.notes || '');
        setReminderTypeId(currentRecord.reminderTypeId);
        setReceiptPhotos(currentRecord.receiptPhotos ?? []);
    }

    const vehicle = vehicles.find(v => idsMatch(v.id, vehicleId));
     

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();

        try {
            const odometerValue = validateOdometer(odometer);
            const dateValue = validateDate(date);
            const costValue = validateCost(cost);

            if (!reminderTypeId) {
                throw new ValidationError('Please select a maintenance type');
            }

            setLoading(true);
            setError(null);

            await updateMaintenanceRecord(recordId, {
                reminderTypeId,
                date: dateValue,
                odometer: odometerValue,
                ...(costValue !== undefined && { cost: costValue, currency: currentRecord?.currency || currency }),
                receiptPhotos,
                notes: notes.trim() || undefined
            });

            onNavigate('vehicle-detail', vehicleId, undefined, reminderTypeId);
        } catch (err) {
            if (err instanceof ValidationError) {
                setError(err.message);
            } else {
                setError('Failed to update maintenance record. Please try again.');
            }
            console.error(err);
        } finally {
            setLoading(false);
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
                <button
                    className="back-btn"
                    onClick={() => onNavigate('vehicle-detail', vehicleId)}
                >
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
                        />
                    </div>
                    <small>Enter the total cost of this service</small>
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
                        {loading ? 'Saving...' : 'Save Changes'}
                    </button>
                </div>
            </form>
        </div>
    );
}
