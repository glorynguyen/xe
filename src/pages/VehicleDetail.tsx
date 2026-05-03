import { useState, useMemo } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { formatDateShort, formatOdometerReading } from '../services/maintenance';
import { formatCurrency } from '../utils/formatting';
import { useCurrency } from '../hooks/useCurrency';
import { Page } from '../types';
import '../styles/VehicalDetail.css';

interface VehicleDetailProps {
  vehicleId: string;
  onNavigate: (page: Page, vehicleId?: string, recordId?: string) => void;
}

export default function VehicleDetail({ vehicleId, onNavigate }: VehicleDetailProps) {
  const { vehicles, deleteVehicle } = useVehicles();
  const { maintenanceRecords, deleteMaintenanceRecord } = useMaintenanceRecords(vehicleId);
  const { reminderTypes } = useReminderTypes();
  const { currency } = useCurrency();

  const [activeTypeId, setActiveTypeId] = useState<string>(() => {
    return localStorage.getItem('vehicleDetail_activeTab') || 'oil-change';
  });
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletingRecordId, setDeletingRecordId] = useState<string | null>(null);

  const vehicle = vehicles.find(v => v.id === vehicleId);

  // Calculate total spend for this vehicle
  const totalSpend = useMemo(() => {
    return maintenanceRecords.reduce((sum, record) => sum + (record.cost || 0), 0);
  }, [maintenanceRecords]);

  const handleTabChange = (typeId: string) => {
    setActiveTypeId(typeId);
    localStorage.setItem('vehicleDetail_activeTab', typeId);
  };

  // Filter records for the active type
  const activeRecords = useMemo(() => {
    return maintenanceRecords
      .filter(r => r.reminderTypeId === activeTypeId)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [maintenanceRecords, activeTypeId]);

  const activeType = reminderTypes.find(t => t.id === activeTypeId);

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
                // We need to pass the activeTypeId to the add page
                // For now, we'll store it in localStorage as a workaround
                // or we can update the onNavigate signature later.
                localStorage.setItem('selectedReminderTypeId', activeTypeId);
                onNavigate('add-oil-change', vehicleId);
              }}
            >
              + Add Record
            </button>
          </div>

          {activeRecords.length === 0 ? (
            <div className="empty-state">
              <p>No records for {activeType?.name}</p>
              <button
                className="btn-primary"
                onClick={() => {
                  localStorage.setItem('selectedReminderTypeId', activeTypeId);
                  onNavigate('add-oil-change', vehicleId);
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
                    >
                      ✏️
                    </button>
                    <button
                      className="btn-delete"
                      onClick={() => setDeletingRecordId(record.id)}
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
