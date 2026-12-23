import { useState } from 'react';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicles } from '../hooks/useVehicles';
import { ReminderType, Page } from '../types';
import '../styles/ManageReminderTypes.css';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { useLanguage } from '../contexts/LanguageProvider';

interface ManageReminderTypesProps {
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

export default function ManageReminderTypes({ onNavigate }: ManageReminderTypesProps) {
  const { reminderTypes, loading, createCustomType, updateReminderType, deleteReminderType } =
    useReminderTypes();
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { distanceLabel, formatDistance, toStorage, toDisplay } = useFormatDistance();
  const { t } = useLanguage();
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingType, setEditingType] = useState<ReminderType | null>(null);
  const [deletingType, setDeletingType] = useState<ReminderType | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🔧');
  const [kmInterval, setKmInterval] = useState('');
  const [initialKmIntervalDisplay, setInitialKmIntervalDisplay] = useState('');
  const [daysInterval, setDaysInterval] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');

  const resetForm = () => {
    setName('');
    setIcon('🔧');
    setKmInterval('');
    setDaysInterval('');
    setSelectedVehicleId('');
  };

  const handleAdd = async () => {
    if (!name.trim()) return;

    await createCustomType(name, icon, {
      km: kmInterval ? Math.round(toStorage(parseInt(kmInterval))) : undefined,
      days: daysInterval ? parseInt(daysInterval) : undefined,
      vehicleId: selectedVehicleId || undefined,
    });

    setShowAddModal(false);
    resetForm();
  };

  const handleUpdate = async () => {
    if (!editingType || !name.trim()) return;

    await updateReminderType(editingType.id, {
      name,
      icon,
      vehicleId: selectedVehicleId || undefined,
      defaultIntervalKm: kmInterval
        ? kmInterval === initialKmIntervalDisplay && editingType.defaultIntervalKm
          ? editingType.defaultIntervalKm
          : Math.round(toStorage(parseInt(kmInterval)))
        : undefined,
      defaultIntervalDays: daysInterval ? parseInt(daysInterval) : undefined,
    });

    setEditingType(null);
    resetForm();
  };

  const handleDelete = async () => {
    if (!deletingType) return;
    await deleteReminderType(deletingType.id);
    setDeletingType(null);
  };

  const openEdit = (type: ReminderType) => {
    setEditingType(type);
    setName(type.name);
    setIcon(type.icon || '🔧');
    const kmDisplay = type.defaultIntervalKm
      ? Math.round(toDisplay(type.defaultIntervalKm)).toString()
      : '';
    setKmInterval(kmDisplay);
    setInitialKmIntervalDisplay(kmDisplay);
    setDaysInterval(type.defaultIntervalDays?.toString() || '');
    setSelectedVehicleId(type.vehicleId || '');
  };

  if (loading || vehiclesLoading)
    return (
      <div className="manage-reminder-types">
        <p>{t('loading')}</p>
      </div>
    );

  return (
    <div className="manage-reminder-types">
      <header className="page-header">
        <button className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← {t('back')}
        </button>
        <h1>{t('maintenanceTypes')}</h1>
        <button
          className="btn-primary"
          onClick={() => setShowAddModal(true)}
          data-testid="add-reminder-type-btn"
        >
          + New Type
        </button>
      </header>

      <div className="types-list">
        {reminderTypes.map((type) => (
          <div key={type.id} className="type-card">
            <div className="type-icon">{type.icon || '🔧'}</div>
            <div className="type-info">
              <div className="type-name">
                {type.name}
                {!type.isCustom && <span className="badge">{t('system')}</span>}
                {type.vehicleId && (
                  <span className="badge vehicle">
                    {vehicles.find((v) => v.id === type.vehicleId)?.nickname || t('vehicle')}
                  </span>
                )}
              </div>
              <div className="type-intervals">
                {type.defaultIntervalKm
                  ? formatDistance(type.defaultIntervalKm)
                  : t('noDistanceInterval').replace('{unit}', distanceLabel)}
                {' / '}
                {type.defaultIntervalDays ? `${type.defaultIntervalDays} ${t('days')}` : t('noDayInterval')}
              </div>
            </div>
            <div className="type-actions">
              <button className="btn-icon" onClick={() => openEdit(type)} data-testid="edit-btn">
                ✏️
              </button>
              {type.isCustom && (
                <button
                  className="btn-icon delete"
                  onClick={() => setDeletingType(type)}
                  data-testid="delete-btn"
                >
                  🗑️
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Add/Edit Modal */}
      {(showAddModal || editingType) && (
        <div
          className="modal-overlay"
          onClick={() => {
            setShowAddModal(false);
            setEditingType(null);
            resetForm();
          }}
        >
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>{editingType ? t('editType') : t('addMaintenanceType')}</h3>

            <div className="form-group">
              <label htmlFor="name">{t('name')}</label>
              <input
                type="text"
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('brakeFluidPlaceholder')}
              />
            </div>

            <div className="form-group">
              <label htmlFor="icon">{t('iconEmoji')}</label>
              <input
                type="text"
                id="icon"
                value={icon}
                onChange={(e) => setIcon(e.target.value)}
                placeholder="🔧"
              />
            </div>

            <div className="form-group">
              <label htmlFor="vehicle">{t('specificVehicle')}</label>
              <select
                id="vehicle"
                value={selectedVehicleId}
                onChange={(e) => setSelectedVehicleId(e.target.value)}
                className="form-select"
              >
                <option value="">{t('allVehiclesGlobal')}</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.nickname}
                  </option>
                ))}
              </select>
              <small>{t('typeVehicleHint')}</small>
            </div>

            <div className="form-grid">
              <div className="form-group">
                <label htmlFor="intervalKm">{t('defaultDistance')} {distanceLabel.toUpperCase()}</label>
                <input
                  type="number"
                  id="intervalKm"
                  value={kmInterval}
                  onChange={(e) => setKmInterval(e.target.value)}
                  placeholder="10000"
                />
              </div>
              <div className="form-group">
                <label htmlFor="intervalDays">{t('defaultDays')}</label>
                <input
                  type="number"
                  id="intervalDays"
                  value={daysInterval}
                  onChange={(e) => setDaysInterval(e.target.value)}
                  placeholder="365"
                />
              </div>
            </div>

            <div className="modal-actions">
              <button
                className="btn-secondary"
                onClick={() => {
                  setShowAddModal(false);
                  setEditingType(null);
                  resetForm();
                }}
              >
                {t('cancel')}
              </button>
              <button className="btn-primary" onClick={editingType ? handleUpdate : handleAdd}>
                {editingType ? t('saveChanges') : t('saveType')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      {deletingType && (
        <div className="modal-overlay" onClick={() => setDeletingType(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>{t('deleteType')}</h3>
            <p>
              {t('deleteTypeConfirm').replace('{name}', deletingType.name)}
            </p>
            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setDeletingType(null)}>
                Cancel
              </button>
              <button className="btn-danger" onClick={handleDelete}>
                {t('delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
