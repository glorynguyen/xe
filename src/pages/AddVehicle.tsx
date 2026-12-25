import { useState, FormEvent } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import { Alert, Button, FormField } from '../components/ui';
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
      setError(t('enterVehicleNickname'));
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
      setError(t('addVehicleFailed'));
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="form-page">
      <header className="form-header">
        <Button variant="ghost" onClick={() => onNavigate('dashboard')}>
          ← {t('back')}
        </Button>
        <h1>{t('addVehicleTitle')}</h1>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
        <FormField id="nickname" label={t('nickname')} required hint={t('nicknameHint')}>
          <input
            type="text"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={t('nicknamePlaceholder')}
            required
            maxLength={50}
          />
        </FormField>

        <FormField id="model" label={`${t('model')} (${t('optional')})`}>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={t('modelPlaceholder')}
            maxLength={100}
          />
        </FormField>

        <FormField id="year" label={`${t('year')} (${t('optional')})`}>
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
            onClick={() => onNavigate('dashboard')}
            disabled={loading}
          >
            {t('cancel')}
          </Button>
          <Button type="submit" loading={loading}>
            {loading ? t('adding') : t('addVehicleAction')}
          </Button>
        </div>
      </form>
    </div>
  );
}
