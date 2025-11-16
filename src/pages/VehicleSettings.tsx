import { useState, FormEvent, useEffect } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { Vehicle } from '../types';
import '../styles/Form.css';

interface VehicleSettingsProps {
  vehicleId: string;
  onNavigate: (page: 'vehicle-detail', vehicleId: string) => void;
}

export default function VehicleSettings({ vehicleId, onNavigate }: VehicleSettingsProps) {
  const { vehicles, updateVehicle } = useVehicles();
  const [vehicle, setVehicle] = useState<Vehicle | undefined>(undefined);
  const [intervalKm, setIntervalKm] = useState('5000');
  const [intervalDays, setIntervalDays] = useState('180');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const currentVehicle = vehicles.find(v => v.id === vehicleId);
    setVehicle(currentVehicle);
    if (currentVehicle) {
      setIntervalKm((currentVehicle.oilChangeIntervalKm || 5000).toString());
      setIntervalDays((currentVehicle.oilChangeIntervalDays || 180).toString());
    }
  }, [vehicles, vehicleId]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    const kmValue = parseInt(intervalKm);
    const daysValue = parseInt(intervalDays);

    if (!intervalKm || kmValue <= 0) {
      setError('Please enter a valid kilometer interval');
      return;
    }

    if (!intervalDays || daysValue <= 0) {
      setError('Please enter a valid day interval');
      return;
    }

    try {
      setLoading(true);
      setError(null);

      await updateVehicle(vehicleId, {
        oilChangeIntervalKm: kmValue,
        oilChangeIntervalDays: daysValue
      });

      onNavigate('vehicle-detail', vehicleId);
    } catch (err) {
      setError('Failed to update settings. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  if (!vehicle) {
    return <div className="form-page">Loading vehicle data...</div>;
  }

  return (
    <div className="form-page">
      <header className="form-header">
        <button className="back-btn" onClick={() => onNavigate('vehicle-detail', vehicleId)}>
          ← Back
        </button>
        <h1>Oil Change Settings</h1>
        <p className="subtitle">for {vehicle.nickname}</p>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
        <div className="settings-info">
          <p>Configure how often you want to change oil for this vehicle. The app will remind you when either condition is met.</p>
        </div>

        <div className="form-group">
          <label htmlFor="intervalKm">
            Change Oil Every (km) <span className="required">*</span>
          </label>
          <input
            type="number"
            id="intervalKm"
            value={intervalKm}
            onChange={(e) => setIntervalKm(e.target.value)}
            placeholder="e.g., 5000"
            required
            min="100"
            step="100"
          />
          <small>Recommended: 3000-5000 km for motorcycles, 5000-10000 km for cars</small>
        </div>

        <div className="form-group">
          <label htmlFor="intervalDays">
            Or Every (days) <span className="required">*</span>
          </label>
          <input
            type="number"
            id="intervalDays"
            value={intervalDays}
            onChange={(e) => setIntervalDays(e.target.value)}
            placeholder="e.g., 180"
            required
            min="30"
            step="30"
          />
          <small>Recommended: 90-180 days (3-6 months) for regular use</small>
        </div>

        <div className="settings-info" style={{ marginTop: '1.5rem', padding: '1rem', backgroundColor: '#f0f7ff', borderRadius: '8px' }}>
          <strong>💡 How it works:</strong>
          <ul style={{ marginTop: '0.5rem', marginLeft: '1.25rem', lineHeight: '1.6' }}>
            <li>You'll be reminded when you reach <strong>{intervalKm} km</strong></li>
            <li>Or after <strong>{intervalDays} days</strong> (about {Math.round(parseInt(intervalDays) / 30)} months)</li>
            <li>Whichever comes first!</li>
          </ul>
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
            {loading ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}