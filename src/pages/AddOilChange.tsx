import { useState, FormEvent } from 'react';
import { useOilChanges } from '../hooks/useOilChanges';
import { useVehicles } from '../hooks/useVehicles';
import { idsMatch } from '../utils/id';
import '../styles/Form.css';
import { validateDate, validateOdometer, ValidationError } from '../utils/validation';

interface AddOilChangeProps {
  vehicleId: string;
  onNavigate: (page: 'vehicle-detail', vehicleId?: string) => void;
}

export default function AddOilChange({ vehicleId, onNavigate }: AddOilChangeProps) {
  const { addOilChange } = useOilChanges(vehicleId);
  const { vehicles } = useVehicles();
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [odometer, setOdometer] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vehicle = vehicles.find(v => idsMatch(v.id, vehicleId));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    try {
      const odometerValue = validateOdometer(odometer);
      const dateValue = validateDate(date);

      setLoading(true);
      setError(null);

      await addOilChange({
        vehicleId,
        date: dateValue,
        odometer: odometerValue,
        notes: notes.trim() || undefined
      });

      onNavigate('vehicle-detail', vehicleId);
    } catch (err) {
      if (err instanceof ValidationError) {
        setError(err.message);
      } else {
        setError('Failed to add oil change record. Please try again.');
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
        <h1>Add Oil Change</h1>
        <p className="subtitle">for {vehicle.nickname}</p>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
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
            {loading ? 'Saving...' : 'Add Oil Change'}
          </button>
        </div>
      </form>
    </div>
  );
}