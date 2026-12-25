import { useEffect, useState, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageProvider';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import {
  calculateNextMaintenance,
  isMaintenanceDue,
  formatDateShort,
  getDaysUntilDue,
  calculateAverageWeeklyKm,
  estimateCurrentOdometer,
  isValidDateValue,
} from '../services/maintenance';
import FeedbackModal from '../components/FeedbackModal';
import { Button, Card, FormField, Select } from '../components/ui';
import SettingsMenu from '../components/SettingsMenu';
import DashboardStats from '../components/DashboardStats';
import OdometerEditor from '../components/OdometerEditor';
import Onboarding from '../components/Onboarding';
import { idsMatch } from '../utils/id';
import {
  DashboardSortOption,
  isDashboardSortOption,
  sortDashboardVehicles,
} from '../utils/dashboardSort';
import { loadNotificationPreferences } from '../utils/notificationPreferences';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { getDocumentStatusCounts } from '../utils/vehicleDocuments';
import { FuelRecord, Page, MaintenanceReminder } from '../types';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { getRecentFuelTrend, formatFuelEfficiency } from '../utils/fuel';
import '../styles/Dashboard.css';

interface DashboardProps {
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

type DashboardStatusFilter = 'all' | 'overdue' | 'upcoming' | 'up-to-date';

type ReminderPreview =
  | MaintenanceReminder
  | {
      reminderTypeId: string;
      reminderTypeName: string;
      noHistory: true;
    };

const DASHBOARD_FILTERS_STORAGE_KEY = 'xe.dashboardFilters';
export const SYNC_BANNER_DISMISSED_STORAGE_KEY = 'xe.syncBannerDismissedUntil';
const SYNC_BANNER_SNOOZE_DAYS = 30;

const isSyncBannerDismissed = () => {
  if (typeof window === 'undefined') return false;
  const until = Date.parse(window.localStorage.getItem(SYNC_BANNER_DISMISSED_STORAGE_KEY) ?? '');
  return Number.isFinite(until) && until > Date.now();
};
const DASHBOARD_STATUS_FILTERS: DashboardStatusFilter[] = [
  'all',
  'overdue',
  'upcoming',
  'up-to-date',
];

interface StoredDashboardFilters {
  searchQuery?: string;
  activeFilter?: DashboardStatusFilter;
  selectedReminderTypeId?: string;
  sortBy?: DashboardSortOption;
}

const isDashboardStatusFilter = (value: unknown): value is DashboardStatusFilter =>
  typeof value === 'string' && DASHBOARD_STATUS_FILTERS.includes(value as DashboardStatusFilter);

const loadStoredDashboardFilters = (): StoredDashboardFilters => {
  if (typeof window === 'undefined') return {};

  try {
    const rawFilters = window.localStorage.getItem(DASHBOARD_FILTERS_STORAGE_KEY);
    if (!rawFilters) return {};

    const parsed = JSON.parse(rawFilters) as Record<string, unknown>;

    return {
      searchQuery: typeof parsed.searchQuery === 'string' ? parsed.searchQuery : undefined,
      activeFilter: isDashboardStatusFilter(parsed.activeFilter) ? parsed.activeFilter : undefined,
      selectedReminderTypeId:
        typeof parsed.selectedReminderTypeId === 'string'
          ? parsed.selectedReminderTypeId
          : undefined,
      sortBy: isDashboardSortOption(parsed.sortBy) ? parsed.sortBy : undefined,
    };
  } catch {
    return {};
  }
};

export default function Dashboard({ onNavigate }: DashboardProps) {
  const { t } = useLanguage();
  const { user, signOut, signInWithGoogle } = useAuth();
  const { vehicles, updateVehicle, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { reminderTypes: allReminderTypes, loading: typesLoading } = useReminderTypes();
  const { documents } = useVehicleDocuments();
  const { fuelRecords, loading: fuelLoading } = useFuelRecords();

  const documentCounts = useMemo(() => getDocumentStatusCounts(documents), [documents]);

  const reminderTypes = useMemo(() => {
    return [...allReminderTypes].sort((a, b) => {
      // Keep oil-change at the very top
      if (a.id === 'oil-change') return -1;
      if (b.id === 'oil-change') return 1;

      // System types before custom types
      if (!a.isCustom && b.isCustom) return -1;
      if (a.isCustom && !b.isCustom) return 1;

      // Otherwise maintain order or sort by name
      return a.name.localeCompare(b.name);
    });
  }, [allReminderTypes]);
  const [storedFilters] = useState(loadStoredDashboardFilters);
  const [signingIn, setSigningIn] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState(storedFilters.searchQuery ?? '');
  const [activeFilter, setActiveFilter] = useState<DashboardStatusFilter>(
    storedFilters.activeFilter ?? 'all',
  );
  const [selectedReminderTypeId, setSelectedReminderTypeId] = useState(
    storedFilters.selectedReminderTypeId ?? 'all',
  );
  const [sortBy, setSortBy] = useState<DashboardSortOption>(storedFilters.sortBy ?? 'urgency');
  const [notificationPreferences] = useState(loadNotificationPreferences);
  const [syncBannerDismissed, setSyncBannerDismissed] = useState(isSyncBannerDismissed);

  const handleDismissSyncBanner = () => {
    const until = new Date();
    until.setDate(until.getDate() + SYNC_BANNER_SNOOZE_DAYS);
    window.localStorage.setItem(SYNC_BANNER_DISMISSED_STORAGE_KEY, until.toISOString());
    setSyncBannerDismissed(true);
  };

  const effectiveSelectedReminderTypeId = useMemo(() => {
    if (typesLoading || selectedReminderTypeId === 'all') {
      return selectedReminderTypeId;
    }

    return reminderTypes.some((type) => idsMatch(type.id, selectedReminderTypeId))
      ? selectedReminderTypeId
      : 'all';
  }, [reminderTypes, selectedReminderTypeId, typesLoading]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    window.localStorage.setItem(
      DASHBOARD_FILTERS_STORAGE_KEY,
      JSON.stringify({
        searchQuery,
        activeFilter,
        selectedReminderTypeId: effectiveSelectedReminderTypeId,
        sortBy,
      }),
    );
  }, [searchQuery, activeFilter, effectiveSelectedReminderTypeId, sortBy]);

  const handleClearFilters = () => {
    setSearchQuery('');
    setActiveFilter('all');
    setSelectedReminderTypeId('all');
    setSortBy('urgency');
  };

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch (error) {
      console.error('Error signing out:', error);
    }
  };

  const handleSignIn = async () => {
    try {
      setSigningIn(true);
      await signInWithGoogle();
    } catch (error) {
      console.error('Error signing in:', error);
      alert('Failed to sign in. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  const vehicleRemindersMap = useMemo(() => {
    const map = new Map<
      string,
      {
        reminders: ReminderPreview[];
        estimatedOdometer: number;
      }
    >();
    vehicles.forEach((vehicle) => {
      const vehicleRecords = maintenanceRecords.filter((r) => idsMatch(r.vehicleId, vehicle.id));

      // Calculate average weekly km from history if not manually set
      const calculatedWeeklyKm = calculateAverageWeeklyKm(vehicleRecords);
      const effectiveVehicle = {
        ...vehicle,
        averageWeeklyKm: vehicle.isAverageWeeklyKmManual
          ? vehicle.averageWeeklyKm
          : calculatedWeeklyKm,
      };

      const estimatedOdometer = estimateCurrentOdometer(effectiveVehicle, vehicleRecords);

      const reminders = reminderTypes.map((type) => {
        // Ignore malformed legacy/imported dates for calculations without mutating stored records.
        const lastRecord = vehicleRecords
          .filter((r) => idsMatch(r.reminderTypeId, type.id) && isValidDateValue(r.date))
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];

        if (!lastRecord) {
          return {
            reminderTypeId: type.id,
            reminderTypeName: type.name,
            noHistory: true as const,
          };
        }
        return calculateNextMaintenance(lastRecord, effectiveVehicle, type, estimatedOdometer);
      });
      map.set(vehicle.id.toString(), { reminders, estimatedOdometer });
    });
    return map;
  }, [vehicles, maintenanceRecords, reminderTypes]);

  const getVehicleReminders = (vehicleId: string) =>
    vehicleRemindersMap.get(vehicleId.toString())?.reminders ?? [];

  const getVisibleVehicleReminders = (vehicleId: string) => {
    const reminders = getVehicleReminders(vehicleId);

    if (effectiveSelectedReminderTypeId === 'all') {
      return reminders;
    }

    return reminders.filter((reminder) =>
      idsMatch(reminder.reminderTypeId, effectiveSelectedReminderTypeId),
    );
  };

  const getVehicleEstimatedOdometer = (vehicleId: string) =>
    vehicleRemindersMap.get(vehicleId.toString())?.estimatedOdometer ?? 0;

  const filteredVehicles = useMemo(() => {
    const getScopedReminders = (vehicleId: string) => {
      const reminders = vehicleRemindersMap.get(vehicleId.toString())?.reminders ?? [];

      if (effectiveSelectedReminderTypeId === 'all') {
        return reminders;
      }

      return reminders.filter((reminder) =>
        idsMatch(reminder.reminderTypeId, effectiveSelectedReminderTypeId),
      );
    };

    const entries = vehicles
      .filter((vehicle) => {
        const query = searchQuery.toLowerCase().trim();
        const matchesSearch =
          !query ||
          vehicle.nickname.toLowerCase().includes(query) ||
          (vehicle.model?.toLowerCase() ?? '').includes(query) ||
          vehicle.year?.toString().includes(query);

        if (!matchesSearch) return false;
        if (activeFilter === 'all') return true;

        const reminders = getScopedReminders(vehicle.id);
        const hasOverdue = reminders.some(
          (r) =>
            'nextChangeDate' in r &&
            isMaintenanceDue(
              r,
              0,
              notificationPreferences.daysBeforeReminder,
              notificationPreferences.kmBeforeReminder,
            ) &&
            getDaysUntilDue(r.nextChangeDate) < 0,
        );
        const hasUpcoming = reminders.some(
          (r) =>
            'nextChangeDate' in r &&
            isMaintenanceDue(
              r,
              0,
              notificationPreferences.daysBeforeReminder,
              notificationPreferences.kmBeforeReminder,
            ),
        );

        if (activeFilter === 'overdue') return hasOverdue;
        if (activeFilter === 'upcoming') return hasUpcoming && !hasOverdue;
        if (activeFilter === 'up-to-date') return !hasUpcoming;
        return true;
      })
      .map((vehicle) => {
        const reminders = getScopedReminders(vehicle.id);
        const dueDays = reminders
          .filter(
            (r): r is Extract<typeof r, { nextChangeDate: Date }> =>
              'nextChangeDate' in r &&
              isMaintenanceDue(
                r,
                0,
                notificationPreferences.daysBeforeReminder,
                notificationPreferences.kmBeforeReminder,
              ),
          )
          .map((r) => getDaysUntilDue(r.nextChangeDate));
        const urgencyScore = dueDays.length > 0 ? Math.min(...dueDays) : Infinity;
        return {
          vehicle,
          urgencyScore,
          estimatedOdometer: vehicleRemindersMap.get(vehicle.id.toString())?.estimatedOdometer ?? 0,
        };
      });

    return sortDashboardVehicles(entries, sortBy).map(({ vehicle }) => vehicle);
  }, [
    vehicles,
    vehicleRemindersMap,
    searchQuery,
    activeFilter,
    effectiveSelectedReminderTypeId,
    sortBy,
    notificationPreferences,
  ]);

  const vehicleFuelTrends = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getRecentFuelTrend>>();
    const recordsByVehicle = fuelRecords.reduce((acc, record) => {
      const key = record.vehicleId.toString();
      const records = acc.get(key) ?? [];
      records.push(record);
      acc.set(key, records);
      return acc;
    }, new Map<string, FuelRecord[]>());

    vehicles.forEach((vehicle) => {
      const records = recordsByVehicle.get(vehicle.id.toString()) ?? [];
      map.set(vehicle.id.toString(), getRecentFuelTrend(records));
    });
    return map;
  }, [vehicles, fuelRecords]);

  const loading = vehiclesLoading || recordsLoading || typesLoading || fuelLoading;

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <div className="header-content">
          <h1>
            <span aria-hidden="true">🚗</span> {t('maintenanceTracker')}
          </h1>
          <div className="user-info">
            {user ? (
              <>
                {user.photoURL && (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || t('user')}
                    className="user-avatar"
                  />
                )}
                <span>{user.displayName || user.email}</span>
              </>
            ) : (
              <div className="guest-info">
                <span className="guest-badge">📱 {t('localMode')}</span>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleSignIn}
                  className="btn-primary btn-small"
                  disabled={signingIn}
                >
                  {signingIn ? t('signingIn') : t('signInCloudSync')}
                </Button>
              </div>
            )}
            <SettingsMenu
              onNavigate={onNavigate}
              onFeedback={() => setShowFeedbackModal(true)}
              onSignOut={handleSignOut}
            />
          </div>
        </div>
      </header>

      <main className="dashboard-content">
        {!user && !syncBannerDismissed && (
          <div className="sync-banner">
            <div className="banner-content">
              <span className="banner-icon">☁️</span>
              <div className="banner-text">
                <strong>{t('wantSyncDevices')}</strong>
                <p>
                  {t('syncBannerDescription')}
                </p>
              </div>
              <div className="banner-actions">
                <Button variant="primary" className="btn-primary" onClick={handleSignIn} disabled={signingIn}>
                  {signingIn ? t('signingIn') : t('signInFree')}
                </Button>
                <button
                  type="button"
                  className="banner-dismiss"
                  onClick={handleDismissSyncBanner}
                  data-testid="dismiss-sync-banner"
                >
                  {t('notNow')}
                </button>
              </div>
            </div>
          </div>
        )}

        <DashboardStats
          vehicles={vehicles}
          maintenanceRecords={maintenanceRecords}
          reminderTypes={reminderTypes}
          fuelRecords={fuelRecords}
          loading={loading}
        />

        {documentCounts.needsAttention > 0 && (
          <button
            type="button"
            className="renewals-banner"
            onClick={() => onNavigate('vehicle-documents')}
            data-testid="renewals-banner"
          >
            <span className="renewals-banner-icon">📁</span>
            <div className="renewals-banner-text">
              <strong>
                {t('documentAttention').replace('{count}', String(documentCounts.needsAttention))}
              </strong>
              <p>
                {documentCounts.expired > 0 && `${t('expiredCount').replace('{count}', String(documentCounts.expired))}`}
                {documentCounts.expired > 0 && documentCounts.expiring > 0 && ' · '}
                {documentCounts.expiring > 0 && `${t('expiringSoonCount').replace('{count}', String(documentCounts.expiring))}`}
              </p>
            </div>
            <span className="renewals-banner-arrow">→</span>
          </button>
        )}

        <div className="dashboard-actions">
          <Button
            variant="primary"
            className="btn-primary"
            onClick={() => onNavigate('add-vehicle')}
            data-testid="add-vehicle-btn"
          >
            {`+ ${t('addVehicleAction')}`}
          </Button>
        </div>

        {loading ? (
          <div className="loading-state">
            <div className="spinner"></div>
            <p>{t('loadingVehicles')}</p>
          </div>
        ) : vehicles.length === 0 ? (
          <Onboarding onNavigate={onNavigate} />
        ) : (
          <>
            <div className="search-filter-section">
              <div className="search-bar-wrapper">
                <span className="search-icon">🔍</span>
                <input
                  type="text"
                  className="search-bar"
                  placeholder={t('searchVehiclesPlaceholder')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    className="search-clear"
                    onClick={() => setSearchQuery('')}
                    aria-label={t('clearSearch')}
                  >
                    ✕
                  </button>
                )}
              </div>
              <div className="filter-chips">
                {DASHBOARD_STATUS_FILTERS.map((filter) => (
                  <button
                    key={filter}
                    className={`filter-chip ${filter} ${activeFilter === filter ? 'active' : ''}`}
                    onClick={() => setActiveFilter(filter)}
                  >
                    {filter === 'all'
                      ? t('all')
                      : filter === 'overdue'
                        ? t('overdue')
                        : filter === 'upcoming'
                          ? t('upcoming')
                          : t('upToDate')}
                  </button>
                ))}
              </div>
              <FormField
                id="reminder-type-filter"
                label={t('serviceType')}
                className="service-type-filter"
              >
                <Select
                  value={effectiveSelectedReminderTypeId}
                  onChange={(e) => setSelectedReminderTypeId(e.target.value)}
                  className="service-type-select"
                >
                  <option value="all">{t('allMaintenanceTypes')}</option>
                  {reminderTypes.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.icon ? `${type.icon} ` : ''}
                      {type.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField
                id="dashboard-sort"
                label={t('sortBy')}
                className="dashboard-sort-filter"
              >
                <Select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as DashboardSortOption)}
                  className="dashboard-sort-select"
                >
                  <option value="urgency">{t('mostUrgent')}</option>
                  <option value="name-asc">{t('nameAZ')}</option>
                  <option value="year-desc">{t('newestYear')}</option>
                  <option value="odometer-desc">{t('highestOdometer')}</option>
                </Select>
              </FormField>
            </div>

            {filteredVehicles.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">🔍</div>
                <h2>{t('noResultsFound')}</h2>
                <p>{t('tryDifferentSearch')}</p>
                <Button variant="primary" className="btn-primary" onClick={handleClearFilters}>
                  {t('clearFilters')}
                </Button>
              </div>
            ) : (
              <div className="vehicles-grid">
                {filteredVehicles.map((vehicle) => {
                  const reminders = getVisibleVehicleReminders(vehicle.id);
                  // Check if any reminder is due (for card styling)
                  const anyDue = (reminders as MaintenanceReminder[]).some(
                    (r) =>
                      r &&
                      isMaintenanceDue(
                        r,
                        0,
                        notificationPreferences.daysBeforeReminder,
                        notificationPreferences.kmBeforeReminder,
                      ),
                  );

                  return (
                    <Card
                      key={vehicle.id}
                      padding="lg"
                      className={`vehicle-card ${anyDue ? 'due' : ''}`}
                      onClick={() => onNavigate('vehicle-detail', vehicle.id)}
                    >
                      <div className="vehicle-header">
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'start',
                          }}
                        >
                          <div>
                            <h3>{vehicle.nickname}</h3>
                            {vehicle.model && <p className="vehicle-model">{vehicle.model}</p>}
                            {vehicle.year && <p className="vehicle-year">{vehicle.year}</p>}

                            {(() => {
                              const trend = vehicleFuelTrends.get(vehicle.id.toString());
                              if (trend && trend.economyValue !== undefined) {
                                const getTrendIcon = (direction: string) => {
                                  if (direction === 'improving') return '↗';
                                  if (direction === 'worsening') return '↘';
                                  if (direction === 'stable') return '→';
                                  return '';
                                };
                                return (
                                  <div
                                    className={`fuel-badge ${trend.trendDirection}`}
                                    title="Recent fuel efficiency"
                                  >
                                    ⛽ {formatFuelEfficiency(trend.economyValue)}{' '}
                                    {getTrendIcon(trend.trendDirection)}
                                  </div>
                                );
                              }
                              return null;
                            })()}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="settings-btn-small"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate('vehicle-settings', vehicle.id);
                            }}
                            title="Settings"
                            aria-label="Settings"
                          >
                            ⚙️
                          </Button>
                        </div>
                      </div>

                      <div className="card-odometer-section" onClick={(e) => e.stopPropagation()}>
                        <OdometerEditor
                          vehicleId={vehicle.id}
                          vehicleName={vehicle.nickname}
                          odometer={getVehicleEstimatedOdometer(vehicle.id)}
                          onUpdate={updateVehicle}
                          variant="quick"
                          showLabel
                        />
                      </div>

                      <div className="vehicle-reminders-list">
                        {reminders.map((reminder) => {
                          const reminderType = reminderTypes.find((t) =>
                            idsMatch(t.id, reminder.reminderTypeId),
                          );
                          const hasHistory = !('noHistory' in reminder);
                          const maintenanceData = hasHistory
                            ? (reminder as ReturnType<typeof calculateNextMaintenance>)
                            : null;
                          const isDue = maintenanceData
                            ? isMaintenanceDue(
                                maintenanceData,
                                0,
                                notificationPreferences.daysBeforeReminder,
                                notificationPreferences.kmBeforeReminder,
                              )
                            : false;
                          const daysUntil = maintenanceData
                            ? getDaysUntilDue(maintenanceData.nextChangeDate)
                            : null;

                          return (
                            <div
                              key={reminder.reminderTypeId}
                              className={`reminder-item ${isDue ? 'due' : ''}`}
                            >
                              <div className="reminder-icon">{reminderType?.icon || '🔧'}</div>
                              <div className="reminder-details">
                                <span className="reminder-name">{reminder.reminderTypeName}</span>
                                {!maintenanceData ? (
                                  <span className="reminder-status">{t('noHistory')}</span>
                                ) : isDue ? (
                                  <span className="reminder-status overdue">
                                    {daysUntil! < 0
                                      ? t('overdueByDays').replace('{days}', String(Math.abs(daysUntil!)))
                                      : t('dueSoon')}
                                  </span>
                                ) : (
                                  <div className="reminder-dates">
                                    <span className="reminder-status">
                                      {t('next')}: {formatDateShort(maintenanceData.nextChangeDate)}
                                    </span>
                                    {maintenanceData.estimatedNextMaintenanceDate && (
                                      <span className="reminder-prediction">
                                        {t('predicted')}: {' '}
                                        {formatDateShort(
                                          maintenanceData.estimatedNextMaintenanceDate,
                                        )}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="quick-log-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onNavigate(
                                    'add-maintenance-record',
                                    vehicle.id,
                                    undefined,
                                    reminder.reminderTypeId,
                                  );
                                }}
                                title={`${t('log')} ${reminder.reminderTypeName}`}
                                aria-label={`${t('log')} ${reminder.reminderTypeName}`}
                              >
                                {`+ ${t('log')}`}
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      {showFeedbackModal && <FeedbackModal onClose={() => setShowFeedbackModal(false)} />}
    </div>
  );
}
