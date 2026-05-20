import { useState, useMemo } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { formatDateShort, formatOdometerReading, calculateAverageWeeklyKm, calculateNextMaintenance, isMaintenanceDue } from '../services/maintenance';
import { formatCurrency } from '../utils/formatting';
import { useCurrency } from '../hooks/useCurrency';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import '../styles/VehicalDetail.css';

interface VehicleDetailProps {
  vehicleId: string;
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
  initialReminderTypeId?: string;
}

export default function VehicleDetail({ vehicleId, onNavigate, initialReminderTypeId }: VehicleDetailProps) {
  const { vehicles, deleteVehicle, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, deleteMaintenanceRecord, loading: recordsLoading } = useMaintenanceRecords(vehicleId);
  const { reminderTypes } = useReminderTypes(vehicleId);
  const { currency } = useCurrency();

  const [activeTypeId, setActiveTypeId] = useState<string>(() => {
    if (initialReminderTypeId) return initialReminderTypeId.toString();
    return localStorage.getItem('vehicleDetail_activeTab') || 'oil-change';
  });

  // Sync prop to state using render-phase adjustment to avoid extra effects/renders
  const [prevInitialId, setPrevInitialId] = useState(initialReminderTypeId);
  if (initialReminderTypeId !== prevInitialId) {
    setPrevInitialId(initialReminderTypeId);
    if (initialReminderTypeId) {
      setActiveTypeId(initialReminderTypeId.toString());
    }
  }

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletingRecordId, setDeletingRecordId] = useState<string | null>(null);

  const vehicle = vehicles.find(v => idsMatch(v.id, vehicleId));

  // Calculate total spend for this vehicle
  const totalSpend = useMemo(() => {
    return maintenanceRecords.reduce((sum, record) => sum + (record.cost || 0), 0);
  }, [maintenanceRecords]);

  // Calculate average weekly mileage
  const averageWeeklyKm = useMemo(() => {
    return vehicle?.averageWeeklyKm || calculateAverageWeeklyKm(maintenanceRecords);
  }, [vehicle, maintenanceRecords]);

  const handleTabChange = (typeId: string) => {
    setActiveTypeId(typeId.toString());
    localStorage.setItem('vehicleDetail_activeTab', typeId.toString());
  };

  // Filter records for the active type
  const activeRecords = useMemo(() => {
    return maintenanceRecords
      .filter(r => idsMatch(r.reminderTypeId, activeTypeId))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [maintenanceRecords, activeTypeId]);

  const activeType = reminderTypes.find(t => idsMatch(t.id, activeTypeId));

  // Calculate next maintenance for the active type
  const activeReminder = useMemo(() => {
    if (!vehicle || !activeType || activeRecords.length === 0) return null;
    
    // Use effective vehicle with calculated average mileage
    const effectiveVehicle = {
      ...vehicle,
      averageWeeklyKm
    };
    
    // Get the latest record for this type (records are already sorted)
    const lastRecord = activeRecords[0];
    
    // Get the very latest odometer reading from ANY record to compare
    const latestOdometer = maintenanceRecords.reduce((max, r) => Math.max(max, r.odometer), 0);
    
    return calculateNextMaintenance(lastRecord, effectiveVehicle, activeType, latestOdometer);
  }, [vehicle, activeType, activeRecords, maintenanceRecords, averageWeeklyKm]);

  const loading = vehiclesLoading;

  if (loading && !vehicle) {
    return (
      <div className="vehicle-detail">
        <p>Loading vehicle data...</p>
      </div>
    );
  }

  if (!vehicle) {
    return (
      <div className="vehicle-detail">
        <p>Vehicle not found</p>
        <button onClick={() => onNavigate('dashboard')}>Back to Dashboard</button>
      </div>
    );
  }

  const handleDeleteVehicle = async () => {
    try {
      await deleteVehicle(vehicleId);
      onNavigate('dashboard');
    } catch (error) {
      console.error('Error deleting vehicle:', error);
      alert('Failed to delete vehicle');
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    try {
      await deleteMaintenanceRecord(recordId);
      setDeletingRecordId(null);
    } catch (error) {
      console.error('Error deleting record:', error);
      alert('Failed to delete maintenance record');
    }
  };

  return (
    <div className="vehicle-detail">
      <header className="detail-header">
        <button className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← Back
        </button>
        <h1>{vehicle.nickname}</h1>
        <div className="vehicle-actions">
          <button
            className="edit-btn"
            onClick={() => onNavigate('edit-vehicle', vehicleId)}
            title="Edit Vehicle"
          >
            ✏️
          </button>
          <button
            className="delete-btn"
            onClick={() => setShowDeleteConfirm(true)}
            title="Delete Vehicle"
          >
            🗑️
          </button>
          <button
            className="settings-btn"
            onClick={() => onNavigate('vehicle-settings', vehicleId)}
            title="Vehicle Settings"
          >
            ⚙️
          </button>
        </div>
      </header>

      <div className="vehicle-info-card">
        <div className="info-grid">
          <div className="info-item">
            <label>Model:</label>
            <span>{vehicle.model || 'N/A'}</span>
          </div>
          <div className="info-item">
            <label>Year:</label>
            <span>{vehicle.year || 'N/A'}</span>
          </div>
          <div className="info-item">
            <label>Avg. Weekly Mileage:</label>
            <span>{averageWeeklyKm ? `${averageWeeklyKm} km` : 'N/A'}</span>
          </div>
          <div className="info-item total-spend">
            <label>Total Spend:</label>
            <span className="spend-value">{formatCurrency(totalSpend, currency)}</span>
          </div>
        </div>
      </div>

      <div className="maintenance-section">
        <div className="tabs-scroll-container">
          <div className="tabs-header">
            {reminderTypes.map(type => (
              <button
                key={type.id}
                className={`tab-btn ${activeTypeId === type.id ? 'active' : ''}`}
                onClick={() => handleTabChange(type.id)}
              >
                <span className="tab-icon">{type.icon || '🔧'}</span>
                <span className="tab-label">{type.name}</span>
              </button>
            ))}
            <button
              className="tab-btn add-type-btn"
              onClick={() => onNavigate('manage-reminder-types')}
              title="Add Custom Reminder Type"
            >
              <span className="tab-icon">+</span>
            </button>
          </div>
        </div>

        <div className="tab-content">
          <div className="section-header">
            <h2>{activeType?.name} History</h2>
            <button
              className="btn-primary"
              onClick={() => {
                onNavigate('add-oil-change', vehicleId, undefined, activeTypeId);
              }}
            >
              + Add Record
            </button>
          </div>

          {activeReminder && (
            <div className={`prediction-summary ${isMaintenanceDue(activeReminder) ? 'due' : ''}`}>
              <div className="prediction-header">
                <h3>Next Service Prediction</h3>
                {isMaintenanceDue(activeReminder) && <span className="due-badge">Due Now</span>}
              </div>
              <div className="prediction-grid">
                <div className="prediction-item">
                  <label>Scheduled Date:</label>
                  <span>{formatDateShort(activeReminder.nextChangeDate)}</span>
                </div>
                <div className="prediction-item">
                  <label>Scheduled Odometer:</label>
                  <span>{formatOdometerReading(activeReminder.nextChangeOdometer)}</span>
                </div>
                {activeReminder.estimatedNextMaintenanceDate && (
                  <div className="prediction-item highlighted">
                    <label>Suggested (Based on Driving):</label>
                    <span className="suggested-date">{formatDateShort(activeReminder.estimatedNextMaintenanceDate)}</span>
                  </div>
                )}
                <div className="prediction-item">
                  <label>Distance Remaining:</label>
                  <span>{formatOdometerReading(activeReminder.kmRemaining)}</span>
                </div>
              </div>
            </div>
          )}

          {recordsLoading ? (
            <div className="loading-state">
              <div className="spinner"></div>
              <p>Loading records...</p>
            </div>
          ) : activeRecords.length === 0 ? (
            <div className="empty-state">
              <p>No records for {activeType?.name}</p>
              <button
                className="btn-primary"
                onClick={() => {
                  onNavigate('add-oil-change', vehicleId, undefined, activeTypeId);
                }}
              >
                Add First Record
              </button>
            </div>
          ) : (
            <div className="records-list">
              {activeRecords.map((record) => (
                <div key={record.id} className="record-item">
                  <div 
                    className="record-info" 
                    onClick={() => onNavigate('view-maintenance-record', vehicleId, record.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="record-date">
                      <strong>{formatDateShort(record.date)}</strong>
                    </div>
                    <div className="record-odometer">
                      {formatOdometerReading(record.odometer)}
                    </div>
                    {record.cost !== undefined && (
                      <div className="record-cost">
                        {formatCurrency(record.cost, record.currency || currency)}
                      </div>
                    )}
                    {record.notes && (
                      <div className="record-notes">
                        <em>{record.notes}</em>
                      </div>
                    )}
                  </div>
                  <div className="record-actions">
                    <button
                      className="btn-edit"
                      onClick={() => onNavigate('edit-oil-change', vehicleId, record.id)}
                      title="Edit Record"
                    >
                      ✏️
                    </button>
                    <button
                      className="btn-delete"
                      onClick={() => setDeletingRecordId(record.id)}
                      title="Delete Record"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showDeleteConfirm && (
        <div className="modal-overlay" onClick={() => setShowDeleteConfirm(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Delete Vehicle?</h3>
            <p>
              This will permanently delete "{vehicle.nickname}" and all its records.
              This action cannot be undone.
            </p>
            <div className="modal-actions">
              <button
                className="btn-secondary"
                onClick={() => setShowDeleteConfirm(false)}
              >
                Cancel
              </button>
              <button
                className="btn-danger"
                onClick={handleDeleteVehicle}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {deletingRecordId && (
        <div className="modal-overlay" onClick={() => setDeletingRecordId(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Delete Record?</h3>
            <p>This action cannot be undone.</p>
            <div className="modal-actions">
              <button
                className="btn-secondary"
                onClick={() => setDeletingRecordId(null)}
              >
                Cancel
              </button>
              <button
                className="btn-danger"
                onClick={() => handleDeleteRecord(deletingRecordId)}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
