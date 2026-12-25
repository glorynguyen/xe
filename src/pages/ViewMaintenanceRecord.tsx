import { useMemo } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { formatDateShort } from '../services/maintenance';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { formatCurrency } from '../utils/formatting';
import ReceiptPhotoUploader from '../components/ReceiptPhotoUploader';
import { idsMatch } from '../utils/id';
import { Page } from '../types';
import { getWarrantyStatus } from '../utils/warranty';
import '../styles/Form.css';
import { useLanguage } from '../contexts/LanguageProvider';
import { Button } from '../components/ui';

interface ViewMaintenanceRecordProps {
  vehicleId: string;
  oilChangeId: string; // Keeping prop name for compatibility, but it's recordId
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

export default function ViewMaintenanceRecord({
  vehicleId,
  oilChangeId: recordId,
  onNavigate,
}: ViewMaintenanceRecordProps) {
  const { maintenanceRecords } = useMaintenanceRecords(vehicleId);
  const { vehicles } = useVehicles();
  const { reminderTypes } = useReminderTypes(vehicleId);
  const { currency } = useCurrency();
  const { formatDistance } = useFormatDistance();
  const { t } = useLanguage();

  const record = useMemo(() => {
    return maintenanceRecords.find((r) => idsMatch(r.id, recordId));
  }, [maintenanceRecords, recordId]);

  const vehicle = vehicles.find((v) => idsMatch(v.id, vehicleId));

  if (!vehicle || !record) {
    return (
      <div className="form-page">
        <p>{t('loadingData')}</p>
        <Button
          variant="ghost"
          className="back-btn"
          onClick={() => onNavigate('vehicle-detail', vehicleId)}
        >
          {t('back')}
        </Button>
      </div>
    );
  }

  const reminderType = reminderTypes.find((t) => idsMatch(t.id, record.reminderTypeId));
  const referenceOdometer = vehicle.currentOdometer || record.odometer;
  const warrantyStatus = getWarrantyStatus(record, referenceOdometer);

  return (
    <div className="form-page">
      <header className="form-header">
        <Button
          variant="ghost"
          className="back-btn"
          onClick={() => onNavigate('vehicle-detail', vehicleId)}
        >
          ← {t('back')}
        </Button>
        <h1>{t('recordDetails')}</h1>
        <p className="subtitle">for {vehicle.nickname}</p>
      </header>

      <div className="form-container view-only">
        <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
          <label
            style={{
              display: 'block',
              fontSize: '0.875rem',
              color: '#666',
              marginBottom: '0.5rem',
            }}
          >
            {t('maintenanceType')}
          </label>
          <div style={{ fontSize: '1.125rem', fontWeight: 500 }}>
            {reminderType ? (
              <>
                {reminderType.icon} {reminderType.name}
              </>
            ) : (
              t('unknown')
            )}
          </div>
        </div>

        <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
          <label
            style={{
              display: 'block',
              fontSize: '0.875rem',
              color: '#666',
              marginBottom: '0.5rem',
            }}
          >
            {t('date')}
          </label>
          <div style={{ fontSize: '1.125rem' }}>{formatDateShort(record.date)}</div>
        </div>

        <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
          <label
            style={{
              display: 'block',
              fontSize: '0.875rem',
              color: '#666',
              marginBottom: '0.5rem',
            }}
          >
            {t('odometerReading')}
          </label>
          <div style={{ fontSize: '1.125rem' }}>{formatDistance(record.odometer)}</div>
        </div>

        {record.cost !== undefined && (
          <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
            <label
              style={{
                display: 'block',
                fontSize: '0.875rem',
                color: '#666',
                marginBottom: '0.5rem',
              }}
            >
              {t('serviceCostLabel')}
            </label>
            <div style={{ fontSize: '1.125rem' }}>
              {formatCurrency(record.cost, record.currency || currency)}
            </div>
          </div>
        )}

        {(record.serviceProviderName ||
          record.serviceProviderPhone ||
          record.serviceProviderAddress) && (
          <div className="form-section view-section">
            <h2>{t('serviceProvider')}</h2>
            {record.serviceProviderName && (
              <div className="view-field">
                <label>{t('workshopOrProvider')}</label>
                <div>{record.serviceProviderName}</div>
              </div>
            )}
            {record.serviceProviderPhone && (
              <div className="view-field">
                <label>{t('providerPhone')}</label>
                <div>{record.serviceProviderPhone}</div>
              </div>
            )}
            {record.serviceProviderAddress && (
              <div className="view-field">
                <label>{t('providerAddress')}</label>
                <div>{record.serviceProviderAddress}</div>
              </div>
            )}
          </div>
        )}

        {warrantyStatus !== 'none' && (
          <div className="form-section view-section">
            <div className="section-title-row">
              <h2>{t('warranty')}</h2>
              <span className={`warranty-badge ${warrantyStatus}`}>
                {warrantyStatus === 'active' ? t('warrantyActive') : t('warrantyExpired')}
              </span>
            </div>
            {record.warrantyUntilDate && (
              <div className="view-field">
                <label>{t('warrantyUntilDate')}</label>
                <div>{formatDateShort(record.warrantyUntilDate)}</div>
              </div>
            )}
            {record.warrantyUntilOdometer && (
              <div className="view-field">
                <label>{t('warrantyUntilOdometer')}</label>
                <div>{formatDistance(record.warrantyUntilOdometer)}</div>
              </div>
            )}
          </div>
        )}

        {record.notes && (
          <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
            <label
              style={{
                display: 'block',
                fontSize: '0.875rem',
                color: '#666',
                marginBottom: '0.5rem',
              }}
            >
              {t('notes')}
            </label>
            <div
              style={{
                fontSize: '1rem',
                padding: '0.75rem',
                background: '#f5f5f5',
                borderRadius: '8px',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                lineHeight: '1.5',
              }}
            >
              {record.notes}
            </div>
          </div>
        )}

        {record.receiptPhotos && record.receiptPhotos.length > 0 && (
          <div className="form-group view-group" style={{ marginBottom: '1.5rem' }}>
            <label
              style={{
                display: 'block',
                fontSize: '0.875rem',
                color: '#666',
                marginBottom: '0.5rem',
              }}
            >
              {t('receiptPhotos')}
            </label>
            <ReceiptPhotoUploader
              vehicleId={vehicleId}
              photos={record.receiptPhotos}
              onChange={() => {}}
              onCapHit={() => {}}
              readOnly={true}
            />
          </div>
        )}

        <div
          className="form-actions view-actions"
          style={{ display: 'flex', gap: '1rem', marginTop: '2rem' }}
        >
          <Button
            type="button"
            variant="secondary"
            onClick={() => onNavigate('vehicle-detail', vehicleId)}
            style={{ flex: 1 }}
          >
            Back
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => onNavigate('edit-oil-change', vehicleId, record.id)}
            style={{ flex: 1 }}
          >
            {t('editRecord')}
          </Button>
        </div>
      </div>
    </div>
  );
}
