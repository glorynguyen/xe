import { useState, FormEvent } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { idsMatch } from '../utils/id';
import { Vehicle, Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import '../styles/Form.css';

interface EditVehicleProps {
  vehicleId: string;
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

export default function EditVehicle({ vehicleId, onNavigate }: EditVehicleProps) {
  const { vehicles, updateVehicle } = useVehicles();
  const { t } = useLanguage();
  const [vehicle, setVehicle] = useState<Vehicle | undefined>(undefined);
  const [nickname, setNickname] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync state during render to avoid extra effects/renders
  const [prevId, setPrevId] = useState<string | null>(null);
  const currentVehicle = vehicles.find((v) => idsMatch(v.id, vehicleId));

  if (currentVehicle && (!prevId || !idsMatch(currentVehicle.id, prevId))) {
    setPrevId(currentVehicle.id.toString());
    setVehicle(currentVehicle);
    setNickname(currentVehicle.nickname);
    setModel(currentVehicle.model || '');
    setYear(currentVehicle.year?.toString() || '');
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!nickname.trim()) {
      setError('{t('enterVehicleNickname')}');
      return;
    }

    try {
      setLoading(true);
      setError(null);

      await updateVehicle(vehicleId, {
        nickname: nickname.trim(),
        model: model.trim() || undefined,
        year: year ? parseInt(year) : undefined,
      });

      onNavigate('vehicle-detail', vehicleId);
    } catch (err) {
      setError('{t('updateVehicleFailed')}');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  if (!vehicle) {
    return <div className="form-page">{t('loadingVehicleData')}</div>;
  }

  return (
    <div className="form-page">
      <header className="form-header">
        <button className="back-btn" onClick={() => onNavigate('vehicle-detail', vehicleId)}>
          ← {t('back')}
        </button>
        <h1>{t('editVehicleTitle')}</h1>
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
            onClick={() => onNavigate('vehicle-detail', vehicleId)}
            disabled={loading}
          >
            {t('cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? t('saving') : t('saveChanges')}
          </button>
        </div>
      </form>
    </div>
  );
}
