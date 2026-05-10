import { useState, FormEvent } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { Page } from '../types';
import '../styles/Form.css';

interface AddVehicleProps {
  onNavigate: (page: Page, vehicleId?: string, oilChangeId?: string, reminderTypeId?: string) => void;
}

export default function AddVehicle({ onNavigate }: AddVehicleProps) {
  const { addVehicle } = useVehicles();
  const [nickname, setNickname] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    
    if (!nickname.trim()) {
      setError('Please enter a nickname for your vehicle');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      
      await addVehicle({
        nickname: nickname.trim(),
        model: model.trim() || undefined,
        year: year ? parseInt(year) : undefined
      });
      
      onNavigate('dashboard');
    } catch (err) {
      setError('Failed to add vehicle. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="form-page">
      <header className="form-header">
        <button className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← Back
        </button>
        <h1>Add Vehicle</h1>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
        <div className="form-group">
          <label htmlFor="nickname">
            Nickname <span className="required">*</span>
          </label>
          <input
            type="text"
            id="nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="e.g., My Honda, Blue Bike"
            required
            maxLength={50}
          />
          <small>Give your vehicle a memorable name</small>
        </div>

        <div className="form-group">
          <label htmlFor="model">Model (optional)</label>
          <input
            type="text"
            id="model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g., Honda Wave 110i, Toyota Camry"
            maxLength={100}
          />
        </div>

        <div className="form-group">
          <label htmlFor="year">Year (optional)</label>
          <input
            type="number"
            id="year"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            placeholder="e.g., 2020"
            min="1900"
            max={new Date().getFullYear() + 1}
          />
        </div>

        {error && <p className="error-message">{error}</p>}

        <div className="form-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onNavigate('dashboard')}
            disabled={loading}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={loading}
          >
            {loading ? 'Adding...' : 'Add Vehicle'}
          </button>
        </div>
      </form>
    </div>
  );
}