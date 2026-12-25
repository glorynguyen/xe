import { FormEvent, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { SUPPORTED_CURRENCIES } from '../utils/currencies';
import { validateDate, validateOdometer, validateCost, ValidationError } from '../utils/validation';
import { idsMatch } from '../utils/id';
import { Page, ReminderType } from '../types';
import { Alert, Button, Checkbox, Select } from '../components/ui';
import FormField from '../components/ui/FormField';
import '../styles/MaintenanceTemplates.css';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { useLanguage } from '../contexts/LanguageProvider';

interface MaintenanceTemplatesProps {
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
  initialVehicleId?: string;
}

interface TemplateDefinition {
  id: string;
  name: string;
  description: string;
  reminderTypeIds: string[];
  defaultNote: string;
}

const MAINTENANCE_TEMPLATES: TemplateDefinition[] = [
  {
    id: 'standard-service',
    name: 'Standard Service',
    description: 'A routine service bundle for the common recurring items.',
    reminderTypeIds: ['oil-change', 'tire-replacement', 'brake-pads'],
    defaultNote: 'Logged from Standard Service template',
  },
  {
    id: 'annual-check',
    name: 'Annual Check',
    description: 'A yearly pass over safety and reliability items.',
    reminderTypeIds: ['brake-pads', 'battery', 'tire-replacement'],
    defaultNote: 'Logged from Annual Check template',
  },
  {
    id: 'road-trip-prep',
    name: 'Road Trip Prep',
    description: 'A quick preparation bundle before longer drives.',
    reminderTypeIds: ['oil-change', 'tire-replacement', 'battery'],
    defaultNote: 'Logged from Road Trip Prep template',
  },
];

export default function MaintenanceTemplates({
  onNavigate,
  initialVehicleId,
}: MaintenanceTemplatesProps) {
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const [selectedVehicleId, setSelectedVehicleId] = useState(initialVehicleId || '');
  const activeVehicleId = selectedVehicleId || vehicles[0]?.id || '';
  const { maintenanceRecords, addMaintenanceRecord } = useMaintenanceRecords(activeVehicleId);
  const { reminderTypes, loading: reminderTypesLoading } = useReminderTypes(activeVehicleId);
  const { currency } = useCurrency();
  const { formatDistance, distanceLabel, toStorage } = useFormatDistance();
  const { t } = useLanguage();
  const currencySymbol = SUPPORTED_CURRENCIES.find((c) => c.code === currency)?.symbol || '$';

  const [selectedTemplateId, setSelectedTemplateId] = useState(MAINTENANCE_TEMPLATES[0].id);
  const [selectedTypeIds, setSelectedTypeIds] = useState<string[]>([]);
  const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [odometer, setOdometer] = useState('');
  const [totalCost, setTotalCost] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedTemplate =
    MAINTENANCE_TEMPLATES.find((template) => template.id === selectedTemplateId) ||
    MAINTENANCE_TEMPLATES[0];
  const vehicle = vehicles.find((v) => idsMatch(v.id, activeVehicleId));

  const availableTemplateItems = useMemo(() => {
    return selectedTemplate.reminderTypeIds
      .map((typeId) => reminderTypes.find((type) => idsMatch(type.id, typeId)))
      .filter((type): type is ReminderType => Boolean(type));
  }, [selectedTemplate, reminderTypes]);

  const effectiveSelectedTypeIds = useMemo(() => {
    if (selectedTypeIds.length > 0) {
      return selectedTypeIds.filter((typeId) =>
        availableTemplateItems.some((type) => idsMatch(type.id, typeId)),
      );
    }
    return availableTemplateItems.map((type) => type.id);
  }, [availableTemplateItems, selectedTypeIds]);

  const handleTemplateChange = (templateId: string) => {
    const nextTemplate =
      MAINTENANCE_TEMPLATES.find((template) => template.id === templateId) ||
      MAINTENANCE_TEMPLATES[0];
    setSelectedTemplateId(templateId);
    setSelectedTypeIds(nextTemplate.reminderTypeIds);
  };

  const handleTypeToggle = (typeId: string) => {
    setSelectedTypeIds((current) => {
      const baseSelection =
        current.length > 0 ? current : availableTemplateItems.map((type) => type.id);
      if (baseSelection.includes(typeId)) {
        return baseSelection.filter((id) => id !== typeId);
      }
      return [...baseSelection, typeId];
    });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();

    try {
      if (!activeVehicleId) {
        throw new ValidationError('Please select a vehicle');
      }

      const selectedItems = availableTemplateItems.filter((type) =>
        effectiveSelectedTypeIds.includes(type.id),
      );
      if (selectedItems.length === 0) {
        throw new ValidationError('Select at least one maintenance item');
      }

      const odometerValue = validateOdometer(odometer);
      const dateValue = validateDate(date);
      const costValue = validateCost(totalCost);

      const odometerKm = Math.round(toStorage(odometerValue));
      const maxOdometer = maintenanceRecords.reduce(
        (max, record) => Math.max(max, record.odometer),
        0,
      );
      if (odometerKm < maxOdometer) {
        throw new ValidationError(
          `Odometer reading cannot be lower than previous record (${formatDistance(maxOdometer)})`,
        );
      }

      setLoading(true);
      setError(null);

      const costPerItem =
        costValue !== undefined ? Number((costValue / selectedItems.length).toFixed(2)) : undefined;
      const cleanNotes = notes.trim();
      const recordNote = cleanNotes
        ? `${selectedTemplate.defaultNote}: ${cleanNotes}`
        : selectedTemplate.defaultNote;

      for (const item of selectedItems) {
        await addMaintenanceRecord({
          vehicleId: activeVehicleId,
          reminderTypeId: item.id,
          date: dateValue,
          odometer: odometerKm,
          ...(costPerItem !== undefined && { cost: costPerItem, currency }),
          notes: recordNote,
        });
      }

      toast.success(`${selectedItems.length} maintenance records created`);
      onNavigate('vehicle-detail', activeVehicleId, undefined, selectedItems[0].id);
    } catch (err) {
      if (err instanceof ValidationError) {
        setError(err.message);
      } else {
        setError('Failed to create template records. Please try again.');
      }
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const isLoading = vehiclesLoading || reminderTypesLoading;

  if (isLoading) {
    return (
      <div className="templates-page">
        <div className="templates-loading">
          <div className="spinner"></div>
          <p>{t('loadingMaintenanceSchedule')}</p>
        </div>
      </div>
    );
  }

  if (vehicles.length === 0) {
    return (
      <div className="templates-page">
        <header className="templates-header">
          <Button variant="ghost" className="back-btn" onClick={() => onNavigate('dashboard')}>
            ← {t('back')}
          </Button>
          <h1>{t('maintenanceTemplates')}</h1>
        </header>
        <div className="templates-empty">
          <h2>{t('noVehiclesForTemplates')}</h2>
          <p>{t('addVehicleForTemplates')}</p>
          <Button variant="primary" className="btn-primary" onClick={() => onNavigate('add-vehicle')}>
            {t('addVehicleAction')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="templates-page">
      <header className="templates-header">
        <Button
          variant="ghost"
          className="back-btn"
          onClick={() =>
            onNavigate(activeVehicleId ? 'vehicle-detail' : 'dashboard', activeVehicleId)
          }
        >
          ← Back
        </Button>
        <div>
          <h1>Maintenance Templates</h1>
          {vehicle && (
            <p className="templates-subtitle">{t('createBundledRecordsFor')} {vehicle.nickname}</p>
          )}
        </div>
      </header>

      <form className="templates-layout" onSubmit={handleSubmit}>
        <section className="templates-panel">
          <FormField id="template-vehicle" label={t('vehicle')} className="form-group templates-form-field">
            <Select
              value={activeVehicleId}
              onChange={(event) => {
                setSelectedVehicleId(event.target.value);
                setSelectedTypeIds([]);
              }}
            >
              {vehicles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.nickname}
                  {item.model ? ` (${item.model})` : ''}
                </option>
              ))}
            </Select>
          </FormField>

          <div className="template-card-grid" role="radiogroup" aria-label={t('maintenanceTemplate')}>
            {MAINTENANCE_TEMPLATES.map((template) => (
              <button
                key={template.id}
                type="button"
                className={`template-card ${selectedTemplateId === template.id ? 'active' : ''}`}
                onClick={() => handleTemplateChange(template.id)}
                role="radio"
                aria-checked={selectedTemplateId === template.id}
              >
                <span className="template-card-icon">🧰</span>
                <span className="template-card-title">{template.id === 'standard-service' ? t('standardService') : template.id === 'annual-check' ? t('annualCheck') : t('roadTripPrep')}</span>
                <span className="template-card-description">{template.id === 'standard-service' ? t('standardServiceDescription') : template.id === 'annual-check' ? t('annualCheckDescription') : t('roadTripPrepDescription')}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="templates-panel">
          <h2>{t('includedItems')}</h2>
          {availableTemplateItems.length === 0 ? (
            <Alert variant="warning" className="template-warning">
              {t('templateMismatch')}
            </Alert>
          ) : (
            <div className="template-items-list">
              {availableTemplateItems.map((type) => (
                <label key={type.id} className="template-item-row">
                  <Checkbox
                    checked={effectiveSelectedTypeIds.includes(type.id)}
                    onChange={() => handleTypeToggle(type.id)}
                  />
                  <span className="template-item-icon">{type.icon || '🔧'}</span>
                  <span className="template-item-name">{type.name}</span>
                </label>
              ))}
            </div>
          )}

          <div className="template-form-grid">
            <FormField id="template-date" label="Date" className="form-group templates-form-field">
              <input
                type="date"
                value={date}
                max={new Date().toISOString().split('T')[0]}
                onChange={(event) => setDate(event.target.value)}
                required
              />
            </FormField>

            <FormField id="template-odometer" label={`${t('odometer')} (${distanceLabel})`} className="form-group templates-form-field">
              <input
                type="number"
                value={odometer}
                min="0"
                step="1"
                placeholder={t('odometerExample')}
                onChange={(event) => setOdometer(event.target.value)}
                required
              />
            </FormField>
          </div>

          <div className="form-group">
            <label htmlFor="template-cost">{t('totalCostOptional')}</label>
            <div className="input-with-prefix">
              <span className="input-prefix">{currencySymbol}</span>
              <input
                id="template-cost"
                type="number"
                value={totalCost}
                min="0"
                step="0.01"
                placeholder="0.00"
                onChange={(event) => setTotalCost(event.target.value)}
              />
            </div>
            <small>{t('splitCostHint')}</small>
          </div>

          <FormField
            id="template-notes"
            label={`${t('notes')} (${t('optional')})`}
            hint={`${notes.length}/500 characters`}
            className="form-group templates-form-field"
          >
            <textarea
              value={notes}
              rows={4}
              maxLength={500}
              placeholder={t('sharedNotesPlaceholder')}
              onChange={(event) => setNotes(event.target.value)}
            />
          </FormField>

          {error && <p className="error-message">{error}</p>}

          <div className="templates-actions">
            <Button
              variant="secondary"
              type="button"
              className="btn-secondary"
              onClick={() =>
                onNavigate(activeVehicleId ? 'vehicle-detail' : 'dashboard', activeVehicleId)
              }
              disabled={loading}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              type="submit"
              className="btn-primary"
              disabled={loading || effectiveSelectedTypeIds.length === 0}
            >
              {loading ? t('creating') : t('createRecords').replace('{count}', String(effectiveSelectedTypeIds.length))}
            </Button>
          </div>
        </section>
      </form>
    </div>
  );
}
