import { useState, FormEvent, useMemo } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { calculateAverageWeeklyKm } from '../services/maintenance';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import '../styles/Form.css';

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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAverageWeeklyKmManual, setIsAverageWeeklyKmManual] = useState(
    () => currentVehicle?.isAverageWeeklyKmManual ?? false,
  );
  const [averageWeeklyKm, setAverageWeeklyKm] = useState(
    () => currentVehicle?.averageWeeklyKm?.toString() || '',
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
    setAverageWeeklyKm(currentVehicle.averageWeeklyKm?.toString() || '');
    setIsAverageWeeklyKmManual(currentVehicle.isAverageWeeklyKmManual ?? false);
  }

  const handleIntervalChange = (typeId: string, field: 'km' | 'days', value: string) => {
    setIntervals((prev) => ({
      ...prev,
      [typeId]: {
        ...prev[typeId],
        [field]: value ? parseInt(value, 10) : undefined,
      },
    }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    // Validate all intervals
    for (const [_typeId, interval] of Object.entries(intervals)) {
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
        reminderIntervals: intervals,
        averageWeeklyKm: averageWeeklyKm ? parseInt(averageWeeklyKm, 10) : undefined,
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
    return <div className="form-page">Loading vehicle data...</div>;
  }

  return (
    <div className="form-page">
      <header className="form-header">
        <button className="back-btn" onClick={() => onNavigate('vehicle-detail', vehicleId)}>
          ← Back
        </button>
        <h1>Maintenance Intervals</h1>
        <p className="subtitle">for {currentVehicle.nickname}</p>
      </header>

      <form onSubmit={handleSubmit} className="form-container">
        <div className="settings-info">
          <p>
            Configure maintenance intervals for each type. The app will remind you when either
            condition is met.
          </p>
        </div>

        {reminderTypes.map((type) => (
          <div key={type.id} className="interval-group">
            <h3 className="interval-group-title">
              <span>{type.icon}</span>
              <span>{type.name}</span>
            </h3>

            <div className="form-group">
              <label htmlFor={`${type.id}-km`}>Every (km)</label>
              <input
                type="number"
                id={`${type.id}-km`}
                value={intervals[type.id]?.km || ''}
                onChange={(e) => handleIntervalChange(type.id, 'km', e.target.value)}
                placeholder={`Default: ${type.defaultIntervalKm || 'N/A'}`}
                min="100"
                step="100"
              />
            </div>

            <div className="form-group">
              <label htmlFor={`${type.id}-days`}>Or Every (days)</label>
              <input
                type="number"
                id={`${type.id}-days`}
                value={intervals[type.id]?.days || ''}
                onChange={(e) => handleIntervalChange(type.id, 'days', e.target.value)}
                placeholder={`Default: ${type.defaultIntervalDays || 'N/A'}`}
                min="1"
                step="1"
              />
              {intervals[type.id]?.days && (
                <small>About {Math.round((intervals[type.id]?.days || 0) / 30)} months</small>
              )}
            </div>
            <div className="form-group">
              <div className="settings-km-header">
                <label htmlFor="averageWeeklyKm">
                  How many km do you drive per week on average?
                </label>
                <span
                  className={`settings-km-badge ${isAverageWeeklyKmManual ? 'manual' : 'auto'}`}
                >
                  {isAverageWeeklyKmManual ? 'Manually set' : 'Auto-calculated'}
                </span>
              </div>
              <input
                type="number"
                id="averageWeeklyKm"
                value={isAverageWeeklyKmManual ? averageWeeklyKm : autoCalculatedWeeklyKm || ''}
                onChange={(e) => {
                  setAverageWeeklyKm(e.target.value);
                  setIsAverageWeeklyKmManual(true);
                }}
                placeholder={
                  autoCalculatedWeeklyKm
                    ? `Auto-calculated: ${autoCalculatedWeeklyKm}`
                    : 'e.g., 200'
                }
                min="0"
                step="10"
              />
              <div className="settings-km-footer">
                <small>
                  Use this for personalized due date predictions based on your driving habits
                </small>
                {isAverageWeeklyKmManual && (
                  <button
                    type="button"
                    className="settings-km-reset"
                    onClick={() => {
                      setIsAverageWeeklyKmManual(false);
                      setAverageWeeklyKm('');
                    }}
                  >
                    Reset to auto-calculated
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}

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
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
