import { useMemo, useState } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { formatDateShort } from '../services/maintenance';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { useLanguage } from '../contexts/LanguageProvider';
import { idsMatch } from '../utils/id';
import { getWarrantyStatus, WarrantyStatus } from '../utils/warranty';
import { MaintenanceRecord, Page, ReminderType, Vehicle } from '../types';
import { Badge, Button } from '../components/ui';
import '../styles/WarrantyCenter.css';

interface WarrantyCenterProps {
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
}

type WarrantyGroup = 'expiring' | 'active' | 'expired';

interface WarrantyEntry {
  record: MaintenanceRecord;
  vehicle?: Vehicle;
  reminderType?: ReminderType;
  status: WarrantyStatus;
  group: WarrantyGroup;
  daysRemaining?: number;
  kmRemaining?: number;
}

const EXPIRING_SOON_DAYS = 30;
const EXPIRING_SOON_KM = 1000;

export default function WarrantyCenter({ onNavigate }: WarrantyCenterProps) {
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { reminderTypes, loading: typesLoading } = useReminderTypes();
  const [activeGroup, setActiveGroup] = useState<WarrantyGroup | 'all'>('all');
  const { formatDistance } = useFormatDistance();
  const { t } = useLanguage();

  const entries = useMemo(() => {
    const now = new Date();
    return maintenanceRecords
      .filter((record) => record.warrantyUntilDate || record.warrantyUntilOdometer)
      .map((record) => {
        const vehicle = vehicles.find((item) => idsMatch(item.id, record.vehicleId));
        const reminderType = reminderTypes.find((item) => idsMatch(item.id, record.reminderTypeId));
        const referenceOdometer = vehicle?.currentOdometer || record.odometer;
        const status = getWarrantyStatus(record, referenceOdometer, now);
        const daysRemaining = record.warrantyUntilDate
          ? Math.ceil((endOfDay(record.warrantyUntilDate).getTime() - now.getTime()) / 86400000)
          : undefined;
        const kmRemaining = record.warrantyUntilOdometer
          ? record.warrantyUntilOdometer - referenceOdometer
          : undefined;
        const isExpiringSoon =
          status === 'active' &&
          ((daysRemaining !== undefined && daysRemaining <= EXPIRING_SOON_DAYS) ||
            (kmRemaining !== undefined && kmRemaining <= EXPIRING_SOON_KM));
        const group: WarrantyGroup =
          status === 'expired' ? 'expired' : isExpiringSoon ? 'expiring' : 'active';

        return {
          record,
          vehicle,
          reminderType,
          status,
          group,
          daysRemaining,
          kmRemaining,
        };
      })
      .sort((a, b) => {
        const order = groupOrder(a.group) - groupOrder(b.group);
        if (order !== 0) return order;
        return urgencyScore(a) - urgencyScore(b);
      });
  }, [maintenanceRecords, vehicles, reminderTypes]);

  const counts = useMemo(
    () => ({
      all: entries.length,
      expiring: entries.filter((entry) => entry.group === 'expiring').length,
      active: entries.filter((entry) => entry.group === 'active').length,
      expired: entries.filter((entry) => entry.group === 'expired').length,
    }),
    [entries],
  );

  const visibleEntries =
    activeGroup === 'all' ? entries : entries.filter((entry) => entry.group === activeGroup);

  const isLoading = recordsLoading || vehiclesLoading || typesLoading;

  return (
    <div className="warranty-center-page">
      <header className="warranty-header">
        <Button
          variant="ghost"
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label={t('backToDashboardLower')}
        >
          ←
        </Button>
        <div>
          <h1>{t('warrantyCenter')}</h1>
          <p>{t('warrantySubtitle')}</p>
        </div>
      </header>

      {isLoading ? (
        <div className="warranty-state">
          <div className="spinner"></div>
          <p>{t('warrantyLoading')}</p>
        </div>
      ) : entries.length === 0 ? (
        <div className="warranty-state">
          <div className="warranty-empty-icon">🧾</div>
          <h2>{t('warrantyEmpty')}</h2>
          <p>
            {t('warrantyEmptyHint')}
          </p>
          <Button
            variant="primary"
            onClick={() => {
              if (vehicles.length > 0) {
                onNavigate('add-maintenance-record', vehicles[0].id);
              } else {
                onNavigate('add-vehicle');
              }
            }}
          >
            {vehicles.length > 0 ? t('warrantyAddRecord') : t('addVehicleAction')}
          </Button>
        </div>
      ) : (
        <main className="warranty-content">
          <section className="warranty-summary" aria-label={t('warrantySummary')}>
            <WarrantyStat label={t('documentsExpiringSoon')} value={counts.expiring} tone="expiring" />
            <WarrantyStat label={t('warrantyActive')} value={counts.active} tone="active" />
            <WarrantyStat label={t('warrantyExpired')} value={counts.expired} tone="expired" />
          </section>

          <div className="warranty-filters" aria-label={t('warrantyFilters')}>
            {(
              [
                ['all', t('all'), counts.all],
                ['expiring', t('documentsExpiringSoon'), counts.expiring],
                ['active', t('warrantyActive'), counts.active],
                ['expired', t('warrantyExpired'), counts.expired],
              ] as const
            ).map(([group, label, count]) => (
              <Button
                key={group}
                type="button"
                variant="ghost"
                className={`warranty-filter ${activeGroup === group ? 'active' : ''}`}
                aria-label={`${label} ${count}`}
                onClick={() => setActiveGroup(group)}
              >
                {label}
                <span>{count}</span>
              </Button>
            ))}
          </div>

          {visibleEntries.length === 0 ? (
            <div className="warranty-state compact">
              <p>{t('warrantyNoItemsInGroup')}</p>
            </div>
          ) : (
            <section className="warranty-list" aria-label={t('warrantyRecords')}>
              {visibleEntries.map((entry) => (
                <button
                  key={entry.record.id}
                  type="button"
                  className={`warranty-row ${entry.group}`}
                  onClick={() =>
                    onNavigate('view-maintenance-record', entry.record.vehicleId, entry.record.id)
                  }
                >
                  <div className="warranty-row-main">
                    <Badge
                      variant={entry.status === 'active' ? 'success' : 'warning'}
                      className="warranty-badge"
                    >
                      {entry.status === 'active'
                        ? entry.group === 'expiring'
                          ? t('documentsExpiringSoon')
                          : t('warrantyActive')
                        : t('warrantyExpired')}
                    </Badge>
                    <h2>{entry.reminderType?.name || t('warrantyMaintenanceRecord')}</h2>
                    <p>
                      {entry.vehicle?.nickname || t('warrantyUnknownVehicle')}
                      {entry.record.serviceProviderName
                        ? ` · ${entry.record.serviceProviderName}`
                        : ''}
                    </p>
                  </div>

                  <div className="warranty-row-details">
                    {entry.record.warrantyUntilDate && (
                      <div>
                        <label>{t('warrantyDate')}</label>
                        <span>{formatDateShort(entry.record.warrantyUntilDate)}</span>
                      </div>
                    )}
                    {entry.record.warrantyUntilOdometer && (
                      <div>
                        <label>{t('warrantyOdometer')}</label>
                        <span>{formatDistance(entry.record.warrantyUntilOdometer)}</span>
                      </div>
                    )}
                    <div>
                      <label>{t('warrantyRemaining')}</label>
                      <span>{formatRemaining(entry, formatDistance, t)}</span>
                    </div>
                  </div>
                </button>
              ))}
            </section>
          )}
        </main>
      )}
    </div>
  );
}

function WarrantyStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: WarrantyGroup;
}) {
  return (
    <div className={`warranty-stat ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function formatRemaining(
  entry: WarrantyEntry,
  formatter: (km: number) => string,
  t: ReturnType<typeof useLanguage>['t'],
) {
  if (entry.status === 'expired') return t('warrantyExpired');

  const parts: string[] = [];
  if (entry.daysRemaining !== undefined) {
    parts.push(`${Math.max(entry.daysRemaining, 0)} ${t('warrantyDays')}`);
  }
  if (entry.kmRemaining !== undefined) {
    parts.push(formatter(Math.max(entry.kmRemaining, 0)));
  }
  return parts.length > 0 ? parts.join(' / ') : t('warrantyActive');
}

function urgencyScore(entry: WarrantyEntry) {
  const dayScore = entry.daysRemaining ?? Number.POSITIVE_INFINITY;
  const kmScore = entry.kmRemaining ?? Number.POSITIVE_INFINITY;
  return Math.min(dayScore, kmScore / 100);
}

function groupOrder(group: WarrantyGroup) {
  if (group === 'expiring') return 0;
  if (group === 'active') return 1;
  return 2;
}

function endOfDay(value: Date) {
  const date = new Date(value);
  date.setHours(23, 59, 59, 999);
  return date;
}
