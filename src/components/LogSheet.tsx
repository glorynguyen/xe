import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { calculateAverageWeeklyKm, estimateCurrentOdometer } from '../services/maintenance';
import { hapticLight, hapticSuccess } from '../utils/haptics';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import '../styles/LogSheet.css';

export const LAST_LOG_VEHICLE_STORAGE_KEY = 'xe.lastLogVehicleId';

interface LogSheetProps {
  onClose: () => void;
  onNavigate: (page: Page, vehicleId?: string) => void;
  /** Vehicle currently in view (e.g. on its detail page); preferred as the default. */
  contextVehicleId?: string | null;
}

type LogTarget = {
  id: 'service' | 'fuel' | 'odometer' | 'document';
  icon: string;
  label: string;
  hint: string;
};

const LOG_TARGETS: LogTarget[] = [
  { id: 'service', icon: '🔧', label: 'Service', hint: 'Oil, tires, brakes…' },
  { id: 'fuel', icon: '⛽', label: 'Fuel', hint: 'Fill-up & cost' },
  { id: 'odometer', icon: '📏', label: 'Odometer', hint: 'Quick reading' },
  { id: 'document', icon: '📄', label: 'Document', hint: 'Insurance, registration' },
];

const supportsClosedBy = () =>
  typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;

export default function LogSheet({ onClose, onNavigate, contextVehicleId }: LogSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { vehicles, updateVehicle, loading } = useVehicles();
  const { maintenanceRecords } = useMaintenanceRecords();
  const { distanceLabel, toDisplay, toStorage } = useFormatDistance();
  const [chosenVehicleId, setChosenVehicleId] = useState<string | null>(null);
  const [step, setStep] = useState<'menu' | 'odometer'>('menu');
  const [odometerValue, setOdometerValue] = useState('');
  const [saving, setSaving] = useState(false);

  const vehicleId = useMemo(() => {
    const candidates = [
      chosenVehicleId,
      contextVehicleId,
      typeof window !== 'undefined' ? localStorage.getItem(LAST_LOG_VEHICLE_STORAGE_KEY) : null,
    ];
    const match = candidates.find(
      (candidate) => candidate && vehicles.some((vehicle) => idsMatch(vehicle.id, candidate)),
    );
    return match ?? vehicles[0]?.id ?? null;
  }, [chosenVehicleId, contextVehicleId, vehicles]);

  const vehicle = vehicles.find((item) => vehicleId && idsMatch(item.id, vehicleId));

  const estimatedOdometer = useMemo(() => {
    if (!vehicle) return 0;
    const records = maintenanceRecords.filter((record) => idsMatch(record.vehicleId, vehicle.id));
    return estimateCurrentOdometer(
      {
        ...vehicle,
        averageWeeklyKm: vehicle.isAverageWeeklyKmManual
          ? vehicle.averageWeeklyKm
          : calculateAverageWeeklyKm(records),
      },
      records,
    );
  }, [vehicle, maintenanceRecords]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    dialog.setAttribute('closedby', 'any');
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }

    const handleClose = () => onClose();
    // Fallback light-dismiss for browsers without `closedby` (e.g. Safari).
    const handleBackdropClick = (event: MouseEvent) => {
      if (supportsClosedBy() || event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('click', handleBackdropClick);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('click', handleBackdropClick);
    };
  }, [onClose]);

  const closeSheet = () => {
    const dialog = dialogRef.current;
    if (dialog && typeof dialog.close === 'function' && dialog.open) {
      dialog.close();
    }
    // The native `close` event is async; notify the parent now so state stays in sync.
    onClose();
  };

  const rememberVehicle = (id: string) => {
    localStorage.setItem(LAST_LOG_VEHICLE_STORAGE_KEY, id);
  };

  const goTo = (page: Page, id?: string) => {
    hapticLight();
    closeSheet();
    onNavigate(page, id);
  };

  const handleTarget = (target: LogTarget['id']) => {
    if (!vehicleId) return;
    rememberVehicle(vehicleId);

    if (target === 'odometer') {
      hapticLight();
      setOdometerValue(
        estimatedOdometer > 0 ? Math.round(toDisplay(estimatedOdometer)).toString() : '',
      );
      setStep('odometer');
      return;
    }

    const pages: Record<Exclude<LogTarget['id'], 'odometer'>, Page> = {
      service: 'add-maintenance-record',
      fuel: 'fuel-tracker',
      document: 'vehicle-documents',
    };
    goTo(pages[target], vehicleId);
  };

  const handleOdometerSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!vehicle) return;

    const reading = Number(odometerValue);
    if (odometerValue.trim() === '' || !Number.isFinite(reading) || reading < 0) {
      toast.error('Please enter a valid odometer reading');
      return;
    }

    try {
      setSaving(true);
      await updateVehicle(vehicle.id, {
        currentOdometer: Math.round(toStorage(reading)),
        currentOdometerUpdatedAt: new Date(),
      });
      hapticSuccess();
      toast.success(`${vehicle.nickname} odometer updated`);
      closeSheet();
    } catch (error) {
      console.error('Failed to update odometer:', error);
      toast.error('Failed to update odometer');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="log-sheet"
      aria-labelledby="log-sheet-title"
      data-testid="log-sheet"
    >
      <div className="log-sheet-handle" aria-hidden="true" />
      <header className="log-sheet-header">
        {step === 'odometer' ? (
          <button
            type="button"
            className="log-sheet-icon-btn"
            onClick={() => setStep('menu')}
            aria-label="Back to log options"
          >
            ←
          </button>
        ) : null}
        <h2 id="log-sheet-title">{step === 'odometer' ? 'Update odometer' : 'Log something'}</h2>
        <button
          type="button"
          className="log-sheet-icon-btn"
          onClick={closeSheet}
          aria-label="Close"
        >
          ×
        </button>
      </header>

      {loading ? (
        <p className="log-sheet-message">Loading vehicles…</p>
      ) : vehicles.length === 0 ? (
        <div className="log-sheet-empty">
          <p>Add a vehicle first, then you can log services, fuel and more.</p>
          <button type="button" className="btn-primary" onClick={() => goTo('add-vehicle')}>
            + Add vehicle
          </button>
        </div>
      ) : (
        <>
          {vehicles.length > 1 && (
            <div className="log-sheet-vehicles" role="radiogroup" aria-label="Vehicle">
              {vehicles.map((item) => {
                const selected = Boolean(vehicleId && idsMatch(item.id, vehicleId));
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`log-sheet-vehicle ${selected ? 'selected' : ''}`}
                    onClick={() => setChosenVehicleId(item.id)}
                  >
                    {item.nickname}
                  </button>
                );
              })}
            </div>
          )}

          {step === 'menu' ? (
            <>
              {vehicles.length === 1 && vehicle && (
                <p className="log-sheet-message">for {vehicle.nickname}</p>
              )}
              <div className="log-sheet-grid">
                {LOG_TARGETS.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    className="log-sheet-option"
                    onClick={() => handleTarget(target.id)}
                    data-testid={`log-${target.id}-btn`}
                  >
                    <span className="log-sheet-option-icon" aria-hidden="true">
                      {target.icon}
                    </span>
                    <span className="log-sheet-option-label">{target.label}</span>
                    <span className="log-sheet-option-hint">{target.hint}</span>
                  </button>
                ))}
              </div>
              <button type="button" className="log-sheet-link" onClick={() => goTo('add-vehicle')}>
                + Add another vehicle
              </button>
            </>
          ) : (
            <form className="log-sheet-odometer" onSubmit={handleOdometerSubmit}>
              <label htmlFor="log-sheet-odometer-input">
                Current reading for {vehicle?.nickname}
              </label>
              <div className="log-sheet-odometer-row">
                <input
                  id="log-sheet-odometer-input"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  value={odometerValue}
                  onChange={(event) => setOdometerValue(event.target.value)}
                  autoFocus
                />
                <span>{distanceLabel}</span>
              </div>
              {estimatedOdometer > 0 && (
                <small>Pre-filled with our estimate based on your driving.</small>
              )}
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save reading'}
              </button>
            </form>
          )}
        </>
      )}
    </dialog>
  );
}
