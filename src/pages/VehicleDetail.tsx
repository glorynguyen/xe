import { useState, useMemo, useCallback } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import {
  formatDateShort,
  calculateAverageWeeklyKm,
  calculateNextMaintenance,
  isMaintenanceDue,
  estimateCurrentOdometer,
} from '../services/maintenance';
import { formatCurrency } from '../utils/formatting';
import { useCurrency } from '../hooks/useCurrency';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { idsMatch } from '../utils/id';
import { loadNotificationPreferences } from '../utils/notificationPreferences';
import OdometerEditor from '../components/OdometerEditor';
import { Badge, Button, Modal } from '../components/ui';
import VehicleTimeline from '../components/VehicleTimeline';
import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import { getWarrantyStatus } from '../utils/warranty';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { getRecentFuelTrend, summarizeFuelRecords } from '../utils/fuel';
import '../styles/VehicalDetail.css';

interface VehicleDetailProps {
  vehicleId: string;
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
  initialReminderTypeId?: string;
}

export default function VehicleDetail({
  vehicleId,
  onNavigate,
  initialReminderTypeId,
}: VehicleDetailProps) {
  const { vehicles, updateVehicle, deleteVehicle, loading: vehiclesLoading } = useVehicles();
  const {
    maintenanceRecords,
    deleteMaintenanceRecord,
    loading: recordsLoading,
  } = useMaintenanceRecords(vehicleId);
  const { reminderTypes } = useReminderTypes(vehicleId);
  const { currency } = useCurrency();
  const { formatDistance, distanceLabel, formatEfficiency, toDisplay } = useFormatDistance();
  const { t } = useLanguage();
  const notificationPreferences = useMemo(() => loadNotificationPreferences(), []);
  const { fuelRecords } = useFuelRecords(vehicleId);

  const [activeTypeId, setActiveTypeId] = useState<string>(() => {
    if (initialReminderTypeId) return initialReminderTypeId.toString();
    return localStorage.getItem('vehicleDetail_activeTab') || 'timeline';
  });

  // Sync prop to state using render-phase adjustment to avoid extra effects/renders
  const [prevInitialId, setPrevInitialId] = useState(initialReminderTypeId);
  if (initialReminderTypeId !== prevInitialId) {
    setPrevInitialId(initialReminderTypeId);
    if (initialReminderTypeId) {
      setActiveTypeId(initialReminderTypeId.toString());
    }
  }

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletingRecordId, setDeletingRecordId] = useState<string | null>(null);
  const closeDeleteConfirm = useCallback(() => setShowDeleteConfirm(false), []);
  const closeDeleteRecordConfirm = useCallback(() => setDeletingRecordId(null), []);

  const vehicle = vehicles.find((v) => idsMatch(v.id, vehicleId));

  // Calculate total spend for this vehicle
  const totalSpend = useMemo(() => {
    return maintenanceRecords.reduce((sum, record) => sum + (record.cost || 0), 0);
  }, [maintenanceRecords]);

  // Calculate average weekly mileage
  const averageWeeklyKm = useMemo(() => {
    if (!vehicle) return undefined;
    return vehicle.isAverageWeeklyKmManual
      ? vehicle.averageWeeklyKm
      : calculateAverageWeeklyKm(maintenanceRecords);
  }, [vehicle, maintenanceRecords]);

  // Calculate estimated odometer
  const estimatedOdometer = useMemo(() => {
    if (!vehicle) return 0;
    const effectiveVehicle = {
      ...vehicle,
      averageWeeklyKm,
    };
    return estimateCurrentOdometer(effectiveVehicle, maintenanceRecords);
  }, [vehicle, averageWeeklyKm, maintenanceRecords]);

  const handleTabChange = (typeId: string) => {
    setActiveTypeId(typeId.toString());
    localStorage.setItem('vehicleDetail_activeTab', typeId.toString());
  };

  const fuelSummary = useMemo(() => {
    if (!fuelRecords || fuelRecords.length === 0) return null;
    return summarizeFuelRecords(fuelRecords);
  }, [fuelRecords]);

  const fuelTrend = useMemo(() => {
    if (!fuelRecords || fuelRecords.length === 0) return null;
    return getRecentFuelTrend(fuelRecords);
  }, [fuelRecords]);

  // Filter records for the active type
  const activeRecords = useMemo(() => {
    return maintenanceRecords
      .filter((r) => idsMatch(r.reminderTypeId, activeTypeId))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [maintenanceRecords, activeTypeId]);

  const activeType = reminderTypes.find((t) => idsMatch(t.id, activeTypeId));

  // Calculate next maintenance for the active type
  const activeReminder = useMemo(() => {
    if (!vehicle || !activeType || activeRecords.length === 0) return null;

    // Use effective vehicle with calculated average mileage
    const effectiveVehicle = {
      ...vehicle,
      averageWeeklyKm,
    };

    // Get the latest record for this type (records are already sorted)
    const lastRecord = activeRecords[0];

    return calculateNextMaintenance(lastRecord, effectiveVehicle, activeType, estimatedOdometer);
  }, [vehicle, activeType, activeRecords, estimatedOdometer, averageWeeklyKm]);

  const activeReminderIsDue = activeReminder
    ? isMaintenanceDue(
        activeReminder,
        0,
        notificationPreferences.daysBeforeReminder,
        notificationPreferences.kmBeforeReminder,
      )
    : false;

  const allRecordsSorted = useMemo(() => {
    return [...maintenanceRecords].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );
  }, [maintenanceRecords]);

  const loading = vehiclesLoading;

  if (loading && !vehicle) {
    return (
      <div className="vehicle-detail">
        <p>{t('loadingVehicleData')}</p>
      </div>
    );
  }

  if (!vehicle) {
    return (
      <div className="vehicle-detail">
        <p>{t('vehicleNotFound')}</p>
        <Button variant="ghost" onClick={() => onNavigate('dashboard')}>{t('backToDashboard')}</Button>
      </div>
    );
  }

  const handleDeleteVehicle = async () => {
    try {
      await deleteVehicle(vehicleId);
      onNavigate('dashboard');
    } catch (error) {
      console.error('Error deleting vehicle:', error);
      alert(t('deleteVehicleFailed'));
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    try {
      await deleteMaintenanceRecord(recordId);
      setDeletingRecordId(null);
    } catch (error) {
      console.error('Error deleting record:', error);
      alert(t('deleteRecordFailed'));
    }
  };

  return (
    <div className="vehicle-detail">
      <header className="detail-header">
        <Button
          variant="ghost"
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
        >
          ← {t('back')}
        </Button>
        <h1>{vehicle.nickname}</h1>
        <div className="vehicle-actions">
          <Button
            variant="ghost"
            className="edit-btn"
            onClick={() => onNavigate('edit-vehicle', vehicleId)}
            title={t('editVehicle')}
            aria-label={t('editVehicle')}
          >
            ✏️
          </Button>
          <Button
            variant="ghost"
            className="delete-btn"
            onClick={() => setShowDeleteConfirm(true)}
            title={t('deleteVehicle')}
            aria-label={t('deleteVehicle')}
          >
            🗑️
          </Button>
          <Button
            variant="ghost"
            className="print-btn"
            onClick={() => window.print()}
            title={t('printExportHistory')}
            aria-label={t('printExportHistory')}
          >
            🖨️
          </Button>
          <Button
            variant="ghost"
            className="template-btn"
            onClick={() => onNavigate('maintenance-templates', vehicleId)}
            title={t('useMaintenanceTemplate')}
            aria-label={t('useMaintenanceTemplate')}
          >
            🧰
          </Button>
          <Button
            variant="ghost"
            className="settings-btn"
            onClick={() => onNavigate('vehicle-settings', vehicleId)}
            title={t('vehicleSettings')}
            aria-label={t('vehicleSettings')}
          >
            ⚙️
          </Button>
        </div>
      </header>

      <div className="vehicle-info-card">
        <div className="info-grid">
          <div className="info-item">
            <label>{t('vehicleModel')}</label>
            <span>{vehicle.model || 'N/A'}</span>
          </div>
          <div className="info-item">
            <label>{t('vehicleYear')}</label>
            <span>{vehicle.year || 'N/A'}</span>
          </div>
          <div className="info-item">
            <label>{t('averageWeeklyMileage')}</label>
            <span>
              {averageWeeklyKm
                ? `${Math.round(toDisplay(averageWeeklyKm))} ${distanceLabel}`
                : 'N/A'}
            </span>
          </div>
          <div className="info-item">
            <label>{t('estimatedOdometer')}</label>
            <OdometerEditor
              vehicleId={vehicle.id}
              vehicleName={vehicle.nickname}
              odometer={estimatedOdometer}
              onUpdate={updateVehicle}
              variant="inline"
            />
          </div>
          <div className="info-item total-spend">
            <label>{t('totalSpend')}</label>
            <span className="spend-value">{formatCurrency(totalSpend, currency)}</span>
          </div>
        </div>
      </div>

      {fuelSummary && fuelTrend && (
        <div className="vehicle-fuel-card">
          <div className="fuel-stats">
            <h3>⛽ {t('fuelInsights')}</h3>
            <p>
              {t('recentEfficiency')} <strong>{formatEfficiency(fuelTrend.economyValue)}</strong>{' '}
              {fuelTrend.trendDirection === 'improving' && (
                <span className="fuel-trend improving">↗</span>
              )}
              {fuelTrend.trendDirection === 'worsening' && (
                <span className="fuel-trend worsening">↘</span>
              )}
              {fuelTrend.trendDirection === 'stable' && '→'}
              <span className="fuel-stat-separator">|</span>
              {t('totalSpend')} <strong>{formatCurrency(fuelSummary.totalCost, currency)}</strong>
            </p>
          </div>
          <Button variant="secondary" className="btn-secondary" onClick={() => onNavigate('fuel-tracker', vehicleId)}>
            {t('openFuelTracker')}
          </Button>
        </div>
      )}

      <div className="maintenance-section">
        <div className="tabs-scroll-container">
          <div className="tabs-header">
            <button
              className={`tab-btn ${activeTypeId === 'timeline' ? 'active' : ''}`}
              onClick={() => handleTabChange('timeline')}
            >
              <span className="tab-icon">⏳</span>
              <span className="tab-label">{t('timeline')}</span>
            </button>
            {reminderTypes.map((type) => (
              <button
                key={type.id}
                className={`tab-btn ${activeTypeId === type.id ? 'active' : ''}`}
                onClick={() => handleTabChange(type.id)}
              >
                <span className="tab-icon">{type.icon || '🔧'}</span>
                <span className="tab-label">{type.name}</span>
              </button>
            ))}
            <button
              className="tab-btn add-type-btn"
              onClick={() => onNavigate('manage-reminder-types')}
              title={t('addCustomReminderType')}
            >
              <span className="tab-icon">+</span>
            </button>
          </div>
        </div>

        <div className="tab-content">
          {activeTypeId === 'timeline' ? (
            <VehicleTimeline vehicleId={vehicleId} onNavigate={onNavigate} />
          ) : (
            <>
              <div className="section-header">
                <h2>{activeType?.name} {t('history')}</h2>
                <Button
                  variant="primary"
                  className="btn-primary"
                  onClick={() => {
                    onNavigate('add-oil-change', vehicleId, undefined, activeTypeId);
                  }}
                >
                  {`+ ${t('addRecord')}`}
                </Button>
              </div>

              {activeReminder && (
                <div className={`prediction-summary ${activeReminderIsDue ? 'due' : ''}`}>
                  <div className="prediction-header">
                    <h3>{t('nextServicePrediction')}</h3>
                    {activeReminderIsDue && (
                      <Badge variant="danger" className="due-badge">
                        {t('dueNow')}
                      </Badge>
                    )}
                  </div>
                  <div className="prediction-grid">
                    <div className="prediction-item">
                      <label>{t('scheduledDate')}</label>
                      <span>{formatDateShort(activeReminder.nextChangeDate)}</span>
                    </div>
                    <div className="prediction-item">
                      <label>{t('scheduledOdometer')}</label>
                      <span>{formatDistance(activeReminder.nextChangeOdometer)}</span>
                    </div>
                    {activeReminder.estimatedNextMaintenanceDate && (
                      <div className="prediction-item highlighted">
                        <label>{t('suggestedBasedOnDriving')}</label>
                        <span className="suggested-date">
                          {formatDateShort(activeReminder.estimatedNextMaintenanceDate)}
                        </span>
                      </div>
                    )}
                    <div className="prediction-item">
                      <label>{t('distanceRemaining')}</label>
                      <span>{formatDistance(activeReminder.kmRemaining)}</span>
                    </div>
                  </div>
                </div>
              )}

              {recordsLoading ? (
                <div className="loading-state">
                  <div className="spinner"></div>
                  <p>{t('loadingRecords')}</p>
                </div>
              ) : activeRecords.length === 0 ? (
                <div className="empty-state">
                  <p>{t('noRecordsFor')} {activeType?.name}</p>
                  <Button
                    variant="primary"
                    className="btn-primary"
                    onClick={() => {
                      onNavigate('add-oil-change', vehicleId, undefined, activeTypeId);
                    }}
                  >
                    {t('addFirstRecord')}
                  </Button>
                </div>
              ) : (
                <div className="records-list">
                  {activeRecords.map((record) =>
                    (() => {
                      const warrantyStatus = getWarrantyStatus(record, estimatedOdometer);
                      return (
                        <div key={record.id} className="record-item">
                          <button
                            type="button"
                            className="record-info"
                            onClick={() =>
                              onNavigate('view-maintenance-record', vehicleId, record.id)
                            }
                          >
                            <div className="record-date">
                              <strong>{formatDateShort(record.date)}</strong>
                            </div>
                            <div className="record-odometer">{formatDistance(record.odometer)}</div>
                            {record.cost !== undefined && (
                              <div className="record-cost">
                                {formatCurrency(record.cost, record.currency || currency)}
                              </div>
                            )}
                            {(record.serviceProviderName || warrantyStatus !== 'none') && (
                              <div className="record-meta">
                                {record.serviceProviderName && (
                                  <span>{record.serviceProviderName}</span>
                                )}
                                {warrantyStatus !== 'none' && (
                                  <Badge
                                    variant={warrantyStatus === 'active' ? 'success' : 'warning'}
                                    size="sm"
                                    className="warranty-badge compact"
                                  >
                                    {warrantyStatus === 'active'
                                      ? t('warrantyActive')
                                      : t('warrantyExpired')}
                                  </Badge>
                                )}
                              </div>
                            )}
                            {record.notes && (
                              <div className="record-notes">
                                <em>{record.notes}</em>
                              </div>
                            )}
                          </button>
                          <div className="record-actions">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="btn-edit"
                              onClick={() => onNavigate('edit-oil-change', vehicleId, record.id)}
                              title={t('editRecord')}
                              aria-label={t('editRecord')}
                            >
                              ✏️
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="btn-delete"
                              onClick={() => setDeletingRecordId(record.id)}
                              title={t('deleteRecord')}
                              aria-label={t('deleteRecord')}
                            >
                              🗑️
                            </Button>
                          </div>
                        </div>
                      );
                    })(),
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Modal
        isOpen={showDeleteConfirm}
        onClose={closeDeleteConfirm}
        title={t('deleteVehicleConfirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeDeleteConfirm}>
              {t('cancel')}
            </Button>
            <Button variant="danger" onClick={handleDeleteVehicle}>
              {t('delete')}
            </Button>
          </>
        }
      >
        <p>{t('deleteVehicleDescription').replace('{name}', vehicle.nickname)}</p>
      </Modal>

      <Modal
        isOpen={Boolean(deletingRecordId)}
        onClose={closeDeleteRecordConfirm}
        title={t('deleteRecordConfirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeDeleteRecordConfirm}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => deletingRecordId && handleDeleteRecord(deletingRecordId)}
            >
              Delete
            </Button>
          </>
        }
      >
        <p>{t('cannotUndo')}</p>
      </Modal>

      {/* Print Only Section */}
      <div className="print-only-section" aria-hidden="true">
        <div className="print-header">
          <h1>{t('vehicleMaintenanceReport')}</h1>
          <h2>{vehicle.nickname}</h2>
          {vehicle.model && (
            <p>
              <strong>{t('vehicleModel')}</strong> {vehicle.model} {vehicle.year ? `(${vehicle.year})` : ''}
            </p>
          )}
        </div>

        <table className="print-details-table">
          <tbody>
            <tr>
              <td>
                <strong>{t('estimatedOdometer')}</strong> {formatDistance(estimatedOdometer)}
              </td>
              <td>
                <strong>{t('averageWeeklyMileage')}</strong>{' '}
                {averageWeeklyKm
                  ? `${Math.round(toDisplay(averageWeeklyKm))} ${distanceLabel}`
                  : 'N/A'}
              </td>
              <td>
                <strong>Total Spend:</strong> {formatCurrency(totalSpend, currency)}
              </td>
            </tr>
          </tbody>
        </table>

        <h3>Service History List</h3>
        <table className="print-records-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Service Category</th>
              <th>Odometer</th>
              <th>Cost</th>
              <th>Notes / Remarks</th>
            </tr>
          </thead>
          <tbody>
            {allRecordsSorted.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center' }}>
                  No maintenance records found.
                </td>
              </tr>
            ) : (
              allRecordsSorted.map((record) => {
                const category =
                  reminderTypes.find((t) => idsMatch(t.id, record.reminderTypeId))?.name ||
                  'Unknown';
                return (
                  <tr key={record.id}>
                    <td>{formatDateShort(record.date)}</td>
                    <td>
                      <strong>{category}</strong>
                    </td>
                    <td>{formatDistance(record.odometer)}</td>
                    <td>
                      {record.cost ? formatCurrency(record.cost, record.currency || currency) : '-'}
                    </td>
                    <td>{record.notes || '-'}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
