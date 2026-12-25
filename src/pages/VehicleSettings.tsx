import { useState, FormEvent, useMemo } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { calculateAverageWeeklyKm } from '../services/maintenance';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import '../styles/Form.css';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { useLanguage } from '../contexts/LanguageProvider';
import { Button, FormField } from '../components/ui';

interface VehicleSettingsProps {
  vehicleId: string;
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

export default function VehicleSettings({ vehicleId, onNavigate }: VehicleSettingsProps) {
  const { distanceLabel, toDisplay, toStorage } = useFormatDistance();
  const { t, locale } = useLanguage();
  const { vehicles, updateVehicle } = useVehicles();
  const { reminderTypes } = useReminderTypes(vehicleId);
  const { maintenanceRecords } = useMaintenanceRecords(vehicleId);
  const currentVehicle = useMemo(
    () => vehicles.find((v) => idsMatch(v.id, vehicleId)),
    [vehicles, vehicleId],
  );

  const autoCalculatedWeeklyKm = useMemo(() => {
    return calculateAverageWeeklyKm(maintenanceRecords);
  }, [maintenanceRecords]);

  const [intervals, setIntervals] = useState<Record<string, { km?: number; days?: number }>>(() => {
    if (!currentVehicle) return {};
    const initialIntervals: Record<string, { km?: number; days?: number }> = {};
    reminderTypes.forEach((type) => {
      const vehicleInterval = currentVehicle.reminderIntervals?.[type.id];
      initialIntervals[type.id] = {
        km: vehicleInterval?.km || type.defaultIntervalKm,
        days: vehicleInterval?.days || type.defaultIntervalDays,
      };
    });
    return initialIntervals;
  });
  const [intervalKmDisplay, setIntervalKmDisplay] = useState<Record<string, string>>(() => {
    if (!currentVehicle) return {};
    const display: Record<string, string> = {};
    reminderTypes.forEach((type) => {
      const km = currentVehicle.reminderIntervals?.[type.id]?.km || type.defaultIntervalKm;
      display[type.id] = km ? Math.round(toDisplay(km)).toString() : '';
    });
    return display;
  });
  const [initialKmDisplay, setInitialKmDisplay] = useState<Record<string, string>>(() => {
    if (!currentVehicle) return {};
    const display: Record<string, string> = {};
    reminderTypes.forEach((type) => {
      const km = currentVehicle.reminderIntervals?.[type.id]?.km || type.defaultIntervalKm;
      display[type.id] = km ? Math.round(toDisplay(km)).toString() : '';
    });
    return display;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAverageWeeklyKmManual, setIsAverageWeeklyKmManual] = useState(
    () => currentVehicle?.isAverageWeeklyKmManual ?? false,
  );
  const [averageWeeklyKm, setAverageWeeklyKm] = useState(() =>
    currentVehicle?.averageWeeklyKm
      ? Math.round(toDisplay(currentVehicle.averageWeeklyKm)).toString()
      : '',
  );
  const [initialAvgWeeklyKmDisplay, setInitialAvgWeeklyKmDisplay] = useState(() =>
    currentVehicle?.averageWeeklyKm
      ? Math.round(toDisplay(currentVehicle.averageWeeklyKm)).toString()
      : '',
  );

  // Sync state during render to avoid extra effects/renders
  const [prevSyncId, setPrevSyncId] = useState<string | null>(null);
  const [prevTypesCount, setPrevTypesCount] = useState(0);

  if (
    currentVehicle &&
    (!prevSyncId ||
      !idsMatch(currentVehicle.id, prevSyncId) ||
      reminderTypes.length !== prevTypesCount)
  ) {
    setPrevSyncId(currentVehicle.id.toString());
    setPrevTypesCount(reminderTypes.length);

    const newIntervals: Record<string, { km?: number; days?: number }> = {};
    reminderTypes.forEach((type) => {
      const vehicleInterval = currentVehicle.reminderIntervals?.[type.id];
      newIntervals[type.id] = {
        km: vehicleInterval?.km || type.defaultIntervalKm,
        days: vehicleInterval?.days || type.defaultIntervalDays,
      };
    });
    setIntervals(newIntervals);
    const newKmDisplay: Record<string, string> = {};
    reminderTypes.forEach((type) => {
      const km = newIntervals[type.id]?.km;
      newKmDisplay[type.id] = km ? Math.round(toDisplay(km)).toString() : '';
    });
    setIntervalKmDisplay(newKmDisplay);
    setInitialKmDisplay(newKmDisplay);
    const avgDisplay = currentVehicle.averageWeeklyKm
      ? Math.round(toDisplay(currentVehicle.averageWeeklyKm)).toString()
      : '';
    setAverageWeeklyKm(avgDisplay);
    setInitialAvgWeeklyKmDisplay(avgDisplay);
    setIsAverageWeeklyKmManual(currentVehicle.isAverageWeeklyKmManual ?? false);
  }

  const handleIntervalChange = (typeId: string, field: 'km' | 'days', value: string) => {
    if (field === 'km') {
      setIntervalKmDisplay((prev) => ({ ...prev, [typeId]: value }));
    } else {
      const parsed = value ? parseInt(value, 10) : undefined;
      setIntervals((prev) => ({
        ...prev,
        [typeId]: {
          ...prev[typeId],
          [field]: parsed,
        },
      }));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    // Convert km display strings to storage values
    const resolvedIntervals: Record<string, { km?: number; days?: number }> = {};
    for (const [typeId, interval] of Object.entries(intervals)) {
      const kmStr = intervalKmDisplay[typeId];
      const kmParsed = kmStr ? parseInt(kmStr, 10) : undefined;
      const unchanged = kmStr === initialKmDisplay[typeId] && interval.km !== undefined;
      resolvedIntervals[typeId] = {
        km: unchanged
          ? interval.km
          : kmParsed !== undefined
            ? Math.round(toStorage(kmParsed))
            : undefined,
        days: interval.days,
      };
    }

    // Validate all intervals
    for (const [_typeId, interval] of Object.entries(resolvedIntervals)) {
      if (interval.km && interval.km <= 0) {
        setError('All kilometer intervals must be positive');
        return;
      }
      if (interval.days && interval.days <= 0) {
        setError('All day intervals must be positive');
        return;
      }
    }

    try {
      setLoading(true);
      setError(null);

      await updateVehicle(vehicleId, {
        reminderIntervals: resolvedIntervals,
        averageWeeklyKm: averageWeeklyKm
          ? averageWeeklyKm === initialAvgWeeklyKmDisplay && currentVehicle?.averageWeeklyKm
            ? currentVehicle.averageWeeklyKm
            : Math.round(toStorage(parseInt(averageWeeklyKm, 10)))
          : undefined,
        isAverageWeeklyKmManual,
      });

      onNavigate('vehicle-detail', vehicleId);
    } catch (err) {
      setError('Failed to update settings. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  if (!currentVehicle) {
    return <div className="form-page">{t('loadingVehicleData')}</div>;
  }

  return (
    <div className="form-page">
      <header className="form-header">
        <Button variant="ghost" onClick={() => onNavigate('vehicle-detail', vehicleId)}>
          <span aria-hidden="true">← </span>{t('back')}
        </Button>
        <h1>{t('maintenanceIntervals')}</h1>
        <p className="subtitle">for {currentVehicle.nickname}</p>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
        <div className="settings-info">
          <p>
            {t('configureMaintenanceIntervals')}
          </p>
        </div>

        {reminderTypes.map((type) => (
          <div key={type.id} className="interval-group">
            <h3 className="interval-group-title">
              <span>{type.icon}</span>
              <span>{type.name}</span>
            </h3>

            <FormField
              id={`${type.id}-km`}
              label={`${t('everyDistance')} (${distanceLabel})`}
              className="form-group"
            >
              <input
                type="number"
                value={intervalKmDisplay[type.id] ?? ''}
                onChange={(e) => handleIntervalChange(type.id, 'km', e.target.value)}
                placeholder={`${t('defaultDistance')}: ${type.defaultIntervalKm ? Math.round(toDisplay(type.defaultIntervalKm)).toLocaleString(locale) : 'N/A'}`}
                min="100"
                step="100"
              />
            </FormField>

            <FormField
              id={`${type.id}-days`}
              label={t('orEveryDays')}
              className="form-group"
              hint={intervals[type.id]?.days
                ? t('aboutMonths').replace('{count}', String(Math.round((intervals[type.id]?.days || 0) / 30)))
                : undefined}
            >
              <input
                type="number"
                value={intervals[type.id]?.days || ''}
                onChange={(e) => handleIntervalChange(type.id, 'days', e.target.value)}
                placeholder={`${t('defaultDistance')}: ${type.defaultIntervalDays || 'N/A'}`}
                min="1"
                step="1"
              />
            </FormField>
            <div className="form-group">
              <div className="settings-km-header">
                <label htmlFor="averageWeeklyKm">
                  {t('weeklyMileageQuestion').replace('{unit}', distanceLabel)}
                </label>
                <span
                  className={`settings-km-badge ${isAverageWeeklyKmManual ? 'manual' : 'auto'}`}
                >
                  {isAverageWeeklyKmManual ? t('manuallySet') : t('autoCalculated')}
                </span>
              </div>
              <input
                type="number"
                id="averageWeeklyKm"
                value={
                  isAverageWeeklyKmManual
                    ? averageWeeklyKm
                    : autoCalculatedWeeklyKm
                      ? Math.round(toDisplay(autoCalculatedWeeklyKm))
                      : ''
                }
                onChange={(e) => {
                  setAverageWeeklyKm(e.target.value);
                  setIsAverageWeeklyKmManual(true);
                }}
                placeholder={
                  autoCalculatedWeeklyKm
                    ? t('autoCalculatedPlaceholder').replace('{value}', autoCalculatedWeeklyKm.toLocaleString(locale))
                    : t('odometerWeeklyExample')
                }
                min="0"
                step="10"
              />
              <div className="settings-km-footer">
                <small>
                  {t('weeklyMileageHint')}
                </small>
                {isAverageWeeklyKmManual && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="settings-km-reset"
                    onClick={() => {
                      setIsAverageWeeklyKmManual(false);
                      setAverageWeeklyKm('');
                    }}
                  >
                    {t('resetToAuto')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        ))}

        {error && <p className="error-message">{error}</p>}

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
            {loading ? t('saving') : t('saveSettings')}
          </Button>
        </div>
      </form>
    </div>
  );
}
