import { useState } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useOilChanges } from '../hooks/useOilChanges';
import { formatDateShort, formatOdometerReading } from '../services/oil';
import '../styles/VehicalDetail.css';

interface VehicleDetailProps {
  vehicleId: string;
  onNavigate: (page: 'dashboard' | 'add-oil-change' | 'edit-vehicle' | 'edit-oil-change' | 'vehicle-settings', vehicleId?: string, oilChangeId?: string) => void;
}

export default function VehicleDetail({ vehicleId, onNavigate }: VehicleDetailProps) {
  const { vehicles, deleteVehicle } = useVehicles();
  const { oilChanges, deleteOilChange } = useOilChanges(vehicleId);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletingChangeId, setDeletingChangeId] = useState<string | null>(null);

  const vehicle = vehicles.find(v => v.id === vehicleId);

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

  const handleDeleteOilChange = async (changeId: string) => {
    try {
      await deleteOilChange(changeId);
      setDeletingChangeId(null);
    } catch (error) {
      console.error('Error deleting oil change:', error);
      alert('Failed to delete oil change record');
    }
  };

  return (
    <div className="vehicle-detail">
      <header className="detail-header">
        <button className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← Back
        </button>
        <h1>{vehicle.nickname}</h1>
        <button
          className="settings-btn"
          onClick={() => onNavigate('vehicle-settings', vehicleId)}
          title="Oil Change Settings"
        >
          ⚙️
        </button>
      </header>

      <div className="vehicle-info-card">
        <h2>Vehicle Information</h2>
        <div className="info-grid">
          <div className="info-item">
            <label>Nickname:</label>
            <span>{vehicle.nickname}</span>
          </div>
          {vehicle.model && (
            <div className="info-item">
              <label>Model:</label>
              <span>{vehicle.model}</span>
            </div>
          )}
          {vehicle.year && (
            <div className="info-item">
              <label>Year:</label>
              <span>{vehicle.year}</span>
            </div>
          )}
          <div className="info-item">
            <label>Change oil every:</label>
            <span>
              {vehicle.oilChangeIntervalKm || 5000} km or{' '}
              {vehicle.oilChangeIntervalDays || 180} days
            </span>
          </div>
        </div>
        <div className="card-actions">
          <button
            className="btn-secondary"
            onClick={() => onNavigate('edit-vehicle', vehicleId)}
          >
            Edit Info
          </button>
          <button
            className="btn-secondary"
            onClick={() => onNavigate('vehicle-settings', vehicleId)}
          >
            ⚙️ Settings
          </button>
          <button
            className="btn-danger"
            onClick={() => setShowDeleteConfirm(true)}
          >
            Delete Vehicle
          </button>
        </div>
      </div>

      <div className="oil-changes-section">
        <div className="section-header">
          <h2>Oil Change History</h2>
          <button
            className="btn-primary"
            onClick={() => onNavigate('add-oil-change', vehicleId)}
          >
            + Add Oil Change
          </button>
        </div>

        {oilChanges.length === 0 ? (
          <div className="empty-state">
            <p>No oil change records yet</p>
            <button
              className="btn-primary"
              onClick={() => onNavigate('add-oil-change', vehicleId)}
            >
              Add First Record
            </button>
          </div>
        ) : (
          <div className="oil-changes-list">
            {oilChanges.map((change) => (
              <div key={change.id} className="oil-change-item">
                <div className="change-info">
                  <div className="change-date">
                    <strong>{formatDateShort(change.date)}</strong>
                  </div>
                  <div className="change-odometer">
                    {formatOdometerReading(change.odometer)}
                  </div>
                  {change.notes && (
                    <div className="change-notes">
                      <em>{change.notes}</em>
                    </div>
                  )}
                </div>
                <div className="change-actions">
                  <button
                    className="btn-edit"
                    onClick={() => onNavigate('edit-oil-change', vehicleId, change.id)}
                    aria-label={`Edit oil change from ${formatDateShort(change.date)}`}
                  >
                    ✏️
                  </button>
                  <button
                    className="btn-delete"
                    onClick={() => setDeletingChangeId(change.id)}
                    aria-label={`Delete oil change from ${formatDateShort(change.date)}`}
                  >
                    🗑️
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showDeleteConfirm && (
        <div className="modal-overlay" onClick={() => setShowDeleteConfirm(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Delete Vehicle?</h3>
            <p>
              This will permanently delete "{vehicle.nickname}" and all its oil change records.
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

      {deletingChangeId && (
        <div className="modal-overlay" onClick={() => setDeletingChangeId(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Delete Oil Change Record?</h3>
            <p>This action cannot be undone.</p>
            <div className="modal-actions">
              <button
                className="btn-secondary"
                onClick={() => setDeletingChangeId(null)}
              >
                Cancel
              </button>
              <button
                className="btn-danger"
                onClick={() => handleDeleteOilChange(deletingChangeId)}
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