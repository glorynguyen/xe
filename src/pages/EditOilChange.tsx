import { useState, FormEvent } from 'react';
import { useOilChanges } from '../hooks/useOilChanges';
import { useVehicles } from '../hooks/useVehicles';
import { idsMatch } from '../utils/id';
import { OilChange } from '../types';
import '../styles/Form.css';

interface EditOilChangeProps {
  vehicleId: string;
  oilChangeId: string;
  onNavigate: (page: 'vehicle-detail', vehicleId: string) => void;
}

// Helper to format date for input[type=date]
const formatDateForInput = (date: Date) => {
  return date.toISOString().split('T')[0];
};

export default function EditOilChange({ vehicleId, oilChangeId, onNavigate }: EditOilChangeProps) {
  const { oilChanges, updateOilChange } = useOilChanges(vehicleId);
  const { vehicles } = useVehicles();
  
  const [oilChange, setOilChange] = useState<OilChange | undefined>(undefined);
  const [date, setDate] = useState('');
  const [odometer, setOdometer] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vehicle = vehicles.find(v => idsMatch(v.id, vehicleId));

  // Sync state during render to avoid extra effects/renders
  const [prevChangeId, setPrevChangeId] = useState<string | null>(null);
  const currentOilChange = oilChanges.find(oc => idsMatch(oc.id, oilChangeId));

  if (currentOilChange && (!prevChangeId || !idsMatch(currentOilChange.id, prevChangeId))) {
    setPrevChangeId(currentOilChange.id.toString());
    setOilChange(currentOilChange);
    setDate(formatDateForInput(currentOilChange.date));
    setOdometer(currentOilChange.odometer.toString());
    setNotes(currentOilChange.notes || '');
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    
    if (!odometer || parseInt(odometer) <= 0) {
      setError('Please enter a valid odometer reading');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      
      await updateOilChange(oilChangeId, {
        date: new Date(date),
        odometer: parseInt(odometer),
        notes: notes.trim() || undefined
      });
      
      onNavigate('vehicle-detail', vehicleId);
    } catch (err) {
      setError('Failed to update oil change record. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  if (!vehicle || !oilChange) {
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
        <h1>Edit Oil Change</h1>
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
            {loading ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}