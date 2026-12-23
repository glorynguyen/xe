import { useState, FormEvent } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import '../styles/Form.css';

interface AddVehicleProps {
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

export default function AddVehicle({ onNavigate }: AddVehicleProps) {
  const { addVehicle } = useVehicles();
  const { t } = useLanguage();
  const [nickname, setNickname] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!nickname.trim()) {
      setError('{t('enterVehicleNickname')}');
      return;
    }

    try {
      setLoading(true);
      setError(null);

      await addVehicle({
        nickname: nickname.trim(),
        model: model.trim() || undefined,
        year: year ? parseInt(year) : undefined,
      });

      onNavigate('dashboard');
    } catch (err) {
      setError('{t('addVehicleFailed')}');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="form-page">
      <header className="form-header">
        <button className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← {t('back')}
        </button>
        <h1>{t('addVehicleTitle')}</h1>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
        <div className="form-group">
          <label htmlFor="nickname">
            {t('nickname')} <span className="required">*</span>
          </label>
          <input
            type="text"
            id="nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={t('nicknamePlaceholder')}
            required
            maxLength={50}
          />
          <small>{t('nicknameHint')}</small>
        </div>

        <div className="form-group">
          <label htmlFor="model">{t('model')} ({t('optional')})</label>
          <input
            type="text"
            id="model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={t('modelPlaceholder')}
            maxLength={100}
          />
        </div>

        <div className="form-group">
          <label htmlFor="year">{t('year')} ({t('optional')})</label>
          <input
            type="number"
            id="year"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            placeholder={t('yearPlaceholder')}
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
            {t('cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? t('adding') : t('addVehicleAction')}
          </button>
        </div>
      </form>
    </div>
  );
}
