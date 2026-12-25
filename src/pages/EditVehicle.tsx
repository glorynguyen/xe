import { useState, FormEvent } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { idsMatch } from '../utils/id';
import { Vehicle, Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import '../styles/Form.css';
import { Alert, Button, FormField } from '../components/ui';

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
      setError(t('enterVehicleNickname'));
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
      setError(t('updateVehicleFailed'));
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
        <Button variant="ghost" onClick={() => onNavigate('vehicle-detail', vehicleId)}>
          <span aria-hidden="true">← </span>{t('back')}
        </Button>
        <h1>{t('editVehicleTitle')}</h1>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
        <FormField
          id="nickname"
          label={t('nickname')}
          required
          hint={t('nicknameHint')}
          className="form-group"
        >
          <input
            type="text"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={t('nicknamePlaceholder')}
            required
            maxLength={50}
          />
        </FormField>

        <FormField
          id="model"
          label={`${t('model')} (${t('optional')})`}
          className="form-group"
        >
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={t('modelPlaceholder')}
            maxLength={100}
          />
        </FormField>

        <FormField
          id="year"
          label={`${t('year')} (${t('optional')})`}
          className="form-group"
        >
          <input
            type="number"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            placeholder={t('yearPlaceholder')}
            min="1900"
            max={new Date().getFullYear() + 1}
          />
        </FormField>

        {error && <Alert variant="error" className="error-message">{error}</Alert>}

        <div className="form-actions">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onNavigate('vehicle-detail', vehicleId)}
            disabled={loading}
          >
            {t('cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={loading}>
            {loading ? t('saving') : t('saveChanges')}
          </Button>
        </div>
      </form>
    </div>
  );
}
