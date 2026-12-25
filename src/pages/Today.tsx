import { FormEvent, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useParts } from '../hooks/useParts';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { loadNotificationPreferences } from '../utils/notificationPreferences';
import { loadSnoozes, saveSnoozes, snoozeUntil, SnoozeMap } from '../utils/snoozes';
import { hapticLight, hapticSuccess } from '../utils/haptics';
import {
  AttentionItem,
  buildTodaySummary,
  OdometerCheckIn,
} from '../utils/todaySummary';
import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import { Alert, Badge, Button } from '../components/ui';
import '../styles/Today.css';

interface TodayProps {
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

const SNOOZE_OPTIONS = [
  { label: '1 week', days: 7 },
  { label: '1 month', days: 30 },
];

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function getGreeting(
  date: Date,
  t: (key: 'greetingMorning' | 'greetingAfternoon' | 'greetingEvening') => string,
) {
  const hour = date.getHours();
  if (hour < 12) return t('greetingMorning');
  if (hour < 18) return t('greetingAfternoon');
  return t('greetingEvening');
}

export default function Today({ onNavigate }: TodayProps) {
  const { user } = useAuth();
  const { t, locale } = useLanguage();
  const { vehicles, updateVehicle, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { reminderTypes, loading: typesLoading } = useReminderTypes();
  const { documents } = useVehicleDocuments();
  const { parts } = useParts();
  const { fuelRecords } = useFuelRecords();
  const { formatDistance } = useFormatDistance();
  const [snoozes, setSnoozes] = useState<SnoozeMap>(() => loadSnoozes());
  const [preferences] = useState(loadNotificationPreferences);
  const [openSnoozeKey, setOpenSnoozeKey] = useState<string | null>(null);

  const loading = vehiclesLoading || recordsLoading || typesLoading;

  const summary = useMemo(
    () =>
      buildTodaySummary({
        vehicles,
        maintenanceRecords,
        reminderTypes,
        documents,
        parts,
        fuelRecords,
        preferences,
        snoozes,
      }),
    [
      vehicles,
      maintenanceRecords,
      reminderTypes,
      documents,
      parts,
      fuelRecords,
      preferences,
      snoozes,
    ],
  );

  const updateSnoozes = (next: SnoozeMap) => {
    setSnoozes(next);
    saveSnoozes(next);
  };

  const handleSnooze = (key: string, title: string, days: number, label: string) => {
    hapticLight();
    const previous = snoozes;
    updateSnoozes({ ...snoozes, [key]: snoozeUntil(days).toISOString() });
    setOpenSnoozeKey(null);

    toast(
      (toastInstance) => (
        <span className="today-toast">
          {t('snoozedFor').replace('{title}', title).replace('{duration}', label)}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="today-toast-undo"
            onClick={() => {
              updateSnoozes(previous);
              toast.dismiss(toastInstance.id);
            }}
          >
            Undo
          </Button>
        </span>
      ),
      { id: `snooze-${key}` },
    );
  };

  const handleUnsnoozeAll = () => {
    updateSnoozes({});
    toast.success(t('snoozedRestored'));
  };

  const firstName = user?.displayName?.split(' ')[0];
  const now = new Date();
  const attentionCount = summary.overdue.length + summary.dueSoon.length;

  const describeItem = (item: AttentionItem) => {
    if (item.kind === 'part') {
      return item.quantity <= 0 ? 'Out of stock' : `Low stock · ${item.quantity} left`;
    }

    const days = item.daysRemaining;
    if (item.kind === 'document') {
      if (days < 0) return `Expired ${plural(Math.abs(days), 'day')} ago`;
      if (days === 0) return 'Expires today';
      return `Expires in ${plural(days, 'day')}`;
    }

    if (item.dueByDistance) return 'Mileage reached — due now';
    if (days < 0) return `Overdue by ${plural(Math.abs(days), 'day')}`;
    if (days === 0) return 'Due today';
    return `Due in ${plural(days, 'day')} · ${formatDistance(item.kmRemaining)} left`;
  };

  const renderPrimaryAction = (item: AttentionItem) => {
    if (item.kind === 'maintenance') {
      return (
        <Button
          type="button"
          variant="primary"
          className="today-action"
          onClick={() => {
            hapticLight();
            onNavigate('add-maintenance-record', item.vehicleId, undefined, item.reminderTypeId);
          }}
          aria-label={`Mark ${item.title} done for ${item.vehicleName}`}
        >
          {t('markDone')}
        </Button>
      );
    }

    if (item.kind === 'document') {
      return (
        <Button
          type="button"
          variant="primary"
          className="today-action"
          onClick={() => onNavigate('vehicle-documents', item.vehicleId)}
          aria-label={`Renew ${item.title}`}
        >
          Renew
        </Button>
      );
    }

    return (
      <Button
        type="button"
        variant="primary"
        className="today-action"
        onClick={() => onNavigate('parts-inventory')}
        aria-label={`Restock ${item.title}`}
      >
        Restock
      </Button>
    );
  };

  const renderItem = (item: AttentionItem) => {
    const snoozeOpen = openSnoozeKey === item.key;
    return (
      <li key={item.key} className={`today-item ${item.severity}`} data-testid="today-item">
        <div className="today-item-main">
          <span className="today-item-icon" aria-hidden="true">
            {item.icon}
          </span>
          <div className="today-item-text">
            <strong className="today-item-title">{item.title}</strong>
            {item.vehicleName && <span className="today-item-vehicle">{item.vehicleName}</span>}
            <span className="today-item-status">{describeItem(item)}</span>
          </div>
        </div>
        <div className="today-item-actions">
          {renderPrimaryAction(item)}
          <Button
            type="button"
            variant="secondary"
            className="today-action"
            aria-expanded={snoozeOpen}
            aria-label={`${t('snooze')} ${item.title}`}
            onClick={() => setOpenSnoozeKey(snoozeOpen ? null : item.key)}
          >
            {t('snooze')}
          </Button>
        </div>
        {snoozeOpen && (
          <div className="today-snooze-options" role="group" aria-label={t('snoozeFor')}>
            {SNOOZE_OPTIONS.map((option) => (
              <Button
                key={option.days}
                type="button"
                variant="ghost"
                className="today-chip"
                onClick={() => handleSnooze(item.key, item.title, option.days, option.days === 7 ? `1 ${t('week')}` : `1 ${t('month')}`)}
              >
                {option.days === 7 ? `1 ${t('week')}` : `1 ${t('month')}`}
              </Button>
            ))}
          </div>
        )}
      </li>
    );
  };

  const renderSection = (
    id: string,
    title: string,
    icon: string,
    items: AttentionItem[],
    className: string,
  ) =>
    items.length > 0 && (
      <section className={`today-section ${className}`} aria-labelledby={id}>
        <h2 id={id} className="today-section-title">
          <span aria-hidden="true">{icon}</span> {title}
          <span className="today-count">{items.length}</span>
        </h2>
        <ul className="today-list">{items.map(renderItem)}</ul>
      </section>
    );

  return (
    <div className="today-page" data-testid="today-page">
      <header className="today-header">
        <div>
          <p className="today-date">
            {new Intl.DateTimeFormat(locale, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            }).format(now)}
          </p>
          <h1>
            {getGreeting(now, t)}
            {firstName ? `, ${firstName}` : ''}
          </h1>
        </div>
        {!loading && attentionCount > 0 && (
          <Badge
            variant="danger"
            className="today-badge"
            aria-label={`${attentionCount} ${t('itemsNeedAttention')}`}
          >
            {attentionCount} {t('due')}
          </Badge>
        )}
      </header>

      <main className="today-content">
        {loading ? (
          <div className="loading-state">
            <div className="spinner"></div>
            <p>{t('checkingDue')}</p>
          </div>
        ) : vehicles.length === 0 ? (
          <div className="today-empty">
            <div className="today-empty-icon" aria-hidden="true">
              🚗
            </div>
            <h2>{t('addFirstVehicle')}</h2>
            <p>{t('addVehicleHint')}</p>
            <Button
              type="button"
              variant="primary"
              onClick={() => onNavigate('add-vehicle')}
              data-testid="today-add-vehicle-btn"
            >
              {`+ ${t('addVehicle')}`}
            </Button>
          </div>
        ) : (
          <>
            {attentionCount === 0 && (
              <Alert variant="success" className="today-all-clear">
                <span aria-hidden="true">✅</span>
                <div>
                  <strong>{t('allCaughtUp')}</strong>
                  <p>{t('nothingDue')}</p>
                </div>
              </Alert>
            )}

            {renderSection('today-overdue', t('overdue'), '🔴', summary.overdue, 'overdue')}
            {renderSection('today-due-soon', t('dueSoon'), '🟠', summary.dueSoon, 'due-soon')}

            {summary.odometerCheckIns.length > 0 && (
              <section className="today-section odometer" aria-labelledby="today-odometer">
                <h2 id="today-odometer" className="today-section-title">
                  <span aria-hidden="true">📏</span> Odometer check-in
                </h2>
                <p className="today-section-hint">{t('freshReadingHint')}</p>
                <ul className="today-list">
                  {summary.odometerCheckIns.map((checkIn) => (
                    <OdometerCheckInRow
                      key={checkIn.key}
                      checkIn={checkIn}
                      onSave={updateVehicle}
                      onSkip={() =>
                        handleSnooze(checkIn.key, `${checkIn.vehicleName} odometer`, 7, '1 week')
                      }
                    />
                  ))}
                </ul>
              </section>
            )}

            <footer className="today-footer">
              {summary.onTrackCount > 0 && (
                <p>
                  <span aria-hidden="true">✅</span> {plural(summary.onTrackCount, 'service')} {t('onTrack')}
                </p>
              )}
              {summary.snoozedCount > 0 && (
                <p>
                  {summary.snoozedCount} snoozed ·{' '}
                  <Button type="button" variant="ghost" size="sm" className="today-link" onClick={handleUnsnoozeAll}>
                    {t('showAgain')}
                  </Button>
                </p>
              )}
              <Button type="button" variant="ghost" size="sm" className="today-link" onClick={() => onNavigate('dashboard')}>
                {t('goToGarage')} →
              </Button>
            </footer>
          </>
        )}
      </main>
    </div>
  );
}

interface OdometerCheckInRowProps {
  checkIn: OdometerCheckIn;
  onSave: (
    vehicleId: string,
    updates: { currentOdometer: number; currentOdometerUpdatedAt: Date },
  ) => Promise<void>;
  onSkip: () => void;
}

function OdometerCheckInRow({ checkIn, onSave, onSkip }: OdometerCheckInRowProps) {
  const { distanceLabel, toDisplay, toStorage } = useFormatDistance();
  const { t } = useLanguage();
  const [value, setValue] = useState(() =>
    checkIn.estimatedOdometer > 0
      ? Math.round(toDisplay(checkIn.estimatedOdometer)).toString()
      : '',
  );
  const [saving, setSaving] = useState(false);
  const inputId = `odometer-${checkIn.vehicleId}`;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const reading = Number(value);
    if (value.trim() === '' || !Number.isFinite(reading) || reading < 0) {
      toast.error(t('validOdometer'));
      return;
    }

    try {
      setSaving(true);
      await onSave(checkIn.vehicleId, {
        currentOdometer: Math.round(toStorage(reading)),
        currentOdometerUpdatedAt: new Date(),
      });
      hapticSuccess();
      toast.success(t('odometerUpdated').replace('{vehicle}', checkIn.vehicleName));
    } catch (error) {
      console.error('Failed to update odometer:', error);
      toast.error(t('odometerUpdateFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="today-item odometer">
      <form className="today-odometer-form" onSubmit={handleSubmit}>
        <label htmlFor={inputId} className="today-item-text">
          <strong className="today-item-title">{checkIn.vehicleName}</strong>
          <span className="today-item-status">
            {checkIn.daysSinceReading === null
              ? t('noReadingYet')
              : t('lastReading').replace('{duration}', `${checkIn.daysSinceReading} ${checkIn.daysSinceReading === 1 ? t('day') : t('days')}`)}
          </span>
        </label>
        <div className="today-odometer-input">
          <input
            id={inputId}
            type="number"
            inputMode="numeric"
            min="0"
            step="1"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-describedby={`${inputId}-unit`}
          />
          <span id={`${inputId}-unit`} className="today-odometer-unit">
            {distanceLabel}
          </span>
        </div>
        <div className="today-item-actions">
          <Button
            type="submit"
            variant="primary"
            className="today-action"
            disabled={saving}
          >
            {saving ? t('savingReading') : t('update')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="today-action"
            onClick={onSkip}
            title={t('hideForWeek')}
          >
            {t('skip')}
          </Button>
        </div>
      </form>
    </li>
  );
}
