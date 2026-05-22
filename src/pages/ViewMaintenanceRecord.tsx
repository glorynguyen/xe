import { useMemo } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { formatDateShort, formatOdometerReading } from '../services/maintenance';
import { formatCurrency } from '../utils/formatting';
import ReceiptPhotoUploader from '../components/ReceiptPhotoUploader';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import { getWarrantyStatus } from '../utils/warranty';
import '../styles/Form.css';

interface ViewMaintenanceRecordProps {
    vehicleId: string;
    oilChangeId: string; // Keeping prop name for compatibility, but it's recordId
    onNavigate: (page: Page, vehicleId?: string, oilChangeId?: string, reminderTypeId?: string) => void;
}

export default function ViewMaintenanceRecord({ vehicleId, oilChangeId: recordId, onNavigate }: ViewMaintenanceRecordProps) {
    const { maintenanceRecords } = useMaintenanceRecords(vehicleId);
    const { vehicles } = useVehicles();
    const { reminderTypes } = useReminderTypes(vehicleId);
    const { currency } = useCurrency();

    const record = useMemo(() => {
        return maintenanceRecords.find(r => idsMatch(r.id, recordId));
    }, [maintenanceRecords, recordId]);

    const vehicle = vehicles.find(v => idsMatch(v.id, vehicleId));

    if (!vehicle || !record) {
        return (
            <div className="form-page">
                <p>Loading data...</p>
                <button className="back-btn" onClick={() => onNavigate('vehicle-detail', vehicleId)}>Back</button>
            </div>
        );
    }

    const reminderType = reminderTypes.find(t => idsMatch(t.id, record.reminderTypeId));
    const referenceOdometer = vehicle.currentOdometer || record.odometer;
    const warrantyStatus = getWarrantyStatus(record, referenceOdometer);

    return (
        <div className="form-page">
            <header className="form-header">
                <button
                    className="back-btn"
                    onClick={() => onNavigate('vehicle-detail', vehicleId)}
                >
                    ← Back
                </button>
                <h1>Record Details</h1>
                <p className="subtitle">for {vehicle.nickname}</p>
            </header>

            <div className="form-container view-only">
                <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'block', fontSize: '0.875rem', color: '#666', marginBottom: '0.5rem' }}>Maintenance Type</label>
                    <div style={{ fontSize: '1.125rem', fontWeight: 500 }}>
                        {reminderType ? <>{reminderType.icon} {reminderType.name}</> : 'Unknown'}
                    </div>
                </div>

                <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'block', fontSize: '0.875rem', color: '#666', marginBottom: '0.5rem' }}>Date</label>
                    <div style={{ fontSize: '1.125rem' }}>
                        {formatDateShort(record.date)}
                    </div>
                </div>

                <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'block', fontSize: '0.875rem', color: '#666', marginBottom: '0.5rem' }}>Odometer Reading</label>
                    <div style={{ fontSize: '1.125rem' }}>
                        {formatOdometerReading(record.odometer)}
                    </div>
                </div>

                {record.cost !== undefined && (
                    <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
                        <label style={{ display: 'block', fontSize: '0.875rem', color: '#666', marginBottom: '0.5rem' }}>Service Cost</label>
                        <div style={{ fontSize: '1.125rem' }}>
                            {formatCurrency(record.cost, record.currency || currency)}
                        </div>
                    </div>
                )}

                {(record.serviceProviderName || record.serviceProviderPhone || record.serviceProviderAddress) && (
                    <div className="form-section view-section">
                        <h2>Service Provider</h2>
                        {record.serviceProviderName && (
                            <div className="view-field">
                                <label>Workshop or Provider</label>
                                <div>{record.serviceProviderName}</div>
                            </div>
                        )}
                        {record.serviceProviderPhone && (
                            <div className="view-field">
                                <label>Provider Phone</label>
                                <div>{record.serviceProviderPhone}</div>
                            </div>
                        )}
                        {record.serviceProviderAddress && (
                            <div className="view-field">
                                <label>Provider Address</label>
                                <div>{record.serviceProviderAddress}</div>
                            </div>
                        )}
                    </div>
                )}

                {warrantyStatus !== 'none' && (
                    <div className="form-section view-section">
                        <div className="section-title-row">
                            <h2>Warranty</h2>
                            <span className={`warranty-badge ${warrantyStatus}`}>
                                {warrantyStatus === 'active' ? 'Warranty Active' : 'Warranty Expired'}
                            </span>
                        </div>
                        {record.warrantyUntilDate && (
                            <div className="view-field">
                                <label>Warranty Until Date</label>
                                <div>{formatDateShort(record.warrantyUntilDate)}</div>
                            </div>
                        )}
                        {record.warrantyUntilOdometer && (
                            <div className="view-field">
                                <label>Warranty Until Odometer</label>
                                <div>{formatOdometerReading(record.warrantyUntilOdometer)}</div>
                            </div>
                        )}
                    </div>
                )}

                {record.notes && (
                    <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
                        <label style={{ display: 'block', fontSize: '0.875rem', color: '#666', marginBottom: '0.5rem' }}>Notes</label>
                        <div style={{ fontSize: '1rem', padding: '0.75rem', background: '#f5f5f5', borderRadius: '8px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: '1.5' }}>
                            {record.notes}
                        </div>
                    </div>
                )}

                {record.receiptPhotos && record.receiptPhotos.length > 0 && (
                    <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
                        <label style={{ display: 'block', fontSize: '0.875rem', color: '#666', marginBottom: '0.5rem' }}>Receipt Photos</label>
                        <ReceiptPhotoUploader
                            vehicleId={vehicleId}
                            photos={record.receiptPhotos}
                            onChange={() => {}}
                            onCapHit={() => {}}
                            readOnly={true}
                        />
                    </div>
                )}

                <div className="form-actions view-actions" style={{ display: 'flex', gap: '1rem', marginTop: '2rem' }}>
                    <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => onNavigate('vehicle-detail', vehicleId)}
                        style={{ flex: 1 }}
                    >
                        Back
                    </button>
                    <button
                        type="button"
                        className="btn-primary"
                        onClick={() => onNavigate('edit-oil-change', vehicleId, record.id)}
                        style={{ flex: 1 }}
                    >
                        Edit Record
                    </button>
                    
                </div>
            </div>
        </div>
    );
}
