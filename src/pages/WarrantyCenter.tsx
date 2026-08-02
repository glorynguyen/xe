import { useMemo, useState } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { formatDateShort } from '../services/maintenance';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { idsMatch } from '../utils/id';
import { getWarrantyStatus, WarrantyStatus } from '../utils/warranty';
import { MaintenanceRecord, Page, ReminderType, Vehicle } from '../types';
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
        <button
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label="Back to dashboard"
        >
          ←
        </button>
        <div>
          <h1>Warranty Center</h1>
          <p>Track covered service work before time or mileage runs out.</p>
        </div>
      </header>

      {isLoading ? (
        <div className="warranty-state">
          <div className="spinner"></div>
          <p>Loading warranties...</p>
        </div>
      ) : entries.length === 0 ? (
        <div className="warranty-state">
          <div className="warranty-empty-icon">🧾</div>
          <h2>No warranties logged</h2>
          <p>
            Add warranty date or odometer details to a maintenance record and they will appear here.
          </p>
          <button
            className="btn-primary"
            onClick={() => {
              if (vehicles.length > 0) {
                onNavigate('add-maintenance-record', vehicles[0].id);
              } else {
                onNavigate('add-vehicle');
              }
            }}
          >
            {vehicles.length > 0 ? 'Add Warranty Record' : 'Add Vehicle'}
          </button>
        </div>
      ) : (
        <main className="warranty-content">
          <section className="warranty-summary" aria-label="Warranty summary">
            <WarrantyStat label="Expiring Soon" value={counts.expiring} tone="expiring" />
            <WarrantyStat label="Active" value={counts.active} tone="active" />
            <WarrantyStat label="Expired" value={counts.expired} tone="expired" />
          </section>

          <div className="warranty-filters" aria-label="Warranty filters">
            {(
              [
                ['all', 'All', counts.all],
                ['expiring', 'Expiring Soon', counts.expiring],
                ['active', 'Active', counts.active],
                ['expired', 'Expired', counts.expired],
              ] as const
            ).map(([group, label, count]) => (
              <button
                key={group}
                type="button"
                className={`warranty-filter ${activeGroup === group ? 'active' : ''}`}
                aria-label={`${label} ${count}`}
                onClick={() => setActiveGroup(group)}
              >
                {label}
                <span>{count}</span>
              </button>
            ))}
          </div>

          {visibleEntries.length === 0 ? (
            <div className="warranty-state compact">
              <p>No warranties in this group.</p>
            </div>
          ) : (
            <section className="warranty-list" aria-label="Warranty records">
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
                    <span className={`warranty-badge ${entry.status}`}>
                      {entry.status === 'active'
                        ? entry.group === 'expiring'
                          ? 'Expiring Soon'
                          : 'Active'
                        : 'Expired'}
                    </span>
                    <h2>{entry.reminderType?.name || 'Maintenance Record'}</h2>
                    <p>
                      {entry.vehicle?.nickname || 'Unknown Vehicle'}
                      {entry.record.serviceProviderName
                        ? ` · ${entry.record.serviceProviderName}`
                        : ''}
                    </p>
                  </div>

                  <div className="warranty-row-details">
                    {entry.record.warrantyUntilDate && (
                      <div>
                        <label>Date</label>
                        <span>{formatDateShort(entry.record.warrantyUntilDate)}</span>
                      </div>
                    )}
                    {entry.record.warrantyUntilOdometer && (
                      <div>
                        <label>Odometer</label>
                        <span>{formatDistance(entry.record.warrantyUntilOdometer)}</span>
                      </div>
                    )}
                    <div>
                      <label>Remaining</label>
                      <span>{formatRemaining(entry, formatDistance)}</span>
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

function formatRemaining(entry: WarrantyEntry, formatter: (km: number) => string) {
  if (entry.status === 'expired') return 'Expired';

  const parts: string[] = [];
  if (entry.daysRemaining !== undefined) {
    parts.push(`${Math.max(entry.daysRemaining, 0)} days`);
  }
  if (entry.kmRemaining !== undefined) {
    parts.push(formatter(Math.max(entry.kmRemaining, 0)));
  }
  return parts.length > 0 ? parts.join(' / ') : 'Active';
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
