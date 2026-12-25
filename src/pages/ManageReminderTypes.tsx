import { useCallback, useState } from 'react';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicles } from '../hooks/useVehicles';
import { ReminderType, Page } from '../types';
import '../styles/ManageReminderTypes.css';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { useLanguage } from '../contexts/LanguageProvider';
import { Button, FormField, Modal, Select } from '../components/ui';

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

  const closeForm = useCallback(() => {
    setShowAddModal(false);
    setEditingType(null);
    setName('');
    setIcon('🔧');
    setKmInterval('');
    setDaysInterval('');
    setSelectedVehicleId('');
  }, []);
  const closeDelete = useCallback(() => setDeletingType(null), []);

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
        <Button
          variant="ghost"
          className="manage-reminder-types__back-button"
          onClick={() => onNavigate('dashboard')}
        >
          ← {t('back')}
        </Button>
        <h1>{t('maintenanceTypes')}</h1>
        <Button
          variant="primary"
          size="sm"
          className="manage-reminder-types__add-button"
          onClick={() => setShowAddModal(true)}
          data-testid="add-reminder-type-btn"
        >
          + New Type
        </Button>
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
              <Button
                variant="ghost"
                size="sm"
                className="manage-reminder-types__icon-button"
                onClick={() => openEdit(type)}
                data-testid="edit-btn"
                aria-label={`${t('editType')}: ${type.name}`}
              >
                ✏️
              </Button>
              {type.isCustom && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="manage-reminder-types__icon-button manage-reminder-types__icon-button--danger"
                  onClick={() => setDeletingType(type)}
                  data-testid="delete-btn"
                  aria-label={`${t('delete')}: ${type.name}`}
                >
                  🗑️
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Add/Edit Modal */}
      <Modal
        isOpen={showAddModal || Boolean(editingType)}
        onClose={closeForm}
        title={editingType ? t('editType') : t('addMaintenanceType')}
        size="md"
        className="manage-reminder-types__modal"
        footer={
          <>
            <Button variant="secondary" onClick={closeForm}>
              {t('cancel')}
            </Button>
            <Button
              onClick={editingType ? handleUpdate : handleAdd}
              disabled={!name.trim()}
            >
              {editingType ? t('saveChanges') : t('saveType')}
            </Button>
          </>
        }
      >
        <div className="manage-reminder-types__form">
          <FormField id="name" label={t('name')}>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('brakeFluidPlaceholder')}
            />
          </FormField>

          <FormField id="icon" label={t('iconEmoji')}>
            <input
              type="text"
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
              placeholder="🔧"
            />
          </FormField>

          <FormField id="vehicle" label={t('specificVehicle')} hint={t('typeVehicleHint')}>
            <Select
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
            </Select>
          </FormField>

          <div className="manage-reminder-types__intervals">
            <FormField id="intervalKm" label={`${t('defaultDistance')} ${distanceLabel.toUpperCase()}`}>
              <input
                type="number"
                min="0"
                value={kmInterval}
                onChange={(e) => setKmInterval(e.target.value)}
                placeholder="10000"
              />
            </FormField>
            <FormField id="intervalDays" label={t('defaultDays')}>
              <input
                type="number"
                min="0"
                value={daysInterval}
                onChange={(e) => setDaysInterval(e.target.value)}
                placeholder="365"
              />
            </FormField>
          </div>
        </div>
      </Modal>

      {/* Delete Confirm */}
      <Modal
        isOpen={Boolean(deletingType)}
        onClose={closeDelete}
        title={t('deleteType')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeDelete}>
              {t('cancel')}
            </Button>
            <Button variant="danger" onClick={handleDelete}>
              {t('delete')}
            </Button>
          </>
        }
      >
        {deletingType && (
          <p>{t('deleteTypeConfirm').replace('{name}', deletingType.name)}</p>
        )}
      </Modal>
    </div>
  );
}
