import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useCurrency } from '../hooks/useCurrency';
import { useLanguage } from '../contexts/LanguageProvider';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useVehicles } from '../hooks/useVehicles';
import { formatDateShort } from '../services/maintenance';
import {
  compressImage,
  deletePhotoLocal,
  getPhotoBlob,
  savePhotoLocal,
} from '../services/photoService';
import { formatCurrency } from '../utils/formatting';
import { idsMatch } from '../utils/id';
import {
  DOCUMENT_TYPE_META,
  DocumentStatus,
  getDaysRemaining,
  getDocumentStatus,
} from '../utils/vehicleDocuments';
import { validateCost, validateOptionalDate, ValidationError } from '../utils/validation';
import { Page, ReceiptPhotoRef, VehicleDocument, VehicleDocumentType } from '../types';
import { Button, FormField, Select } from '../components/ui';
import '../styles/VehicleDocuments.css';

interface VehicleDocumentsProps {
  onNavigate: (page: Page, vehicleId?: string) => void;
  /** Pre-select this vehicle in the document form (e.g. from Today or the log sheet). */
  initialVehicleId?: string;
}

const DOCUMENT_TYPES = Object.keys(DOCUMENT_TYPE_META) as VehicleDocumentType[];

const todayValue = () => new Date().toISOString().split('T')[0];

const emptyForm = () => ({
  type: 'insurance' as VehicleDocumentType,
  title: '',
  provider: '',
  policyNumber: '',
  issueDate: '',
  expiryDate: '',
  cost: '',
  notes: '',
});

export default function VehicleDocuments({ onNavigate, initialVehicleId }: VehicleDocumentsProps) {
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const {
    documents,
    loading: documentsLoading,
    addDocument,
    updateDocument,
    deleteDocument,
  } = useVehicleDocuments();
  const { currency } = useCurrency();
  const { t } = useLanguage();

  const [filterVehicleId, setFilterVehicleId] = useState('all');
  const [activeGroup, setActiveGroup] = useState<DocumentStatus | 'all'>('all');
  const [formVehicleId, setFormVehicleId] = useState(initialVehicleId ?? '');
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<ReceiptPhotoRef[]>([]);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const isLoading = vehiclesLoading || documentsLoading;
  const effectiveFormVehicleId = formVehicleId || vehicles[0]?.id || '';

  const vehicleName = (vehicleId: string) =>
    vehicles.find((vehicle) => idsMatch(vehicle.id, vehicleId))?.nickname ?? t('documentsUnknownVehicle');

  // Resolve thumbnails for attached scans from the local blob store.
  useEffect(() => {
    let cancelled = false;
    const urls: Record<string, string> = {};
    (async () => {
      for (const photo of photos) {
        const blob = await getPhotoBlob(photo.id);
        if (blob) urls[photo.id] = URL.createObjectURL(blob);
      }
      if (!cancelled) setPhotoUrls(urls);
    })();
    return () => {
      cancelled = true;
      Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [photos]);

  const entries = useMemo(() => {
    const now = new Date();
    return documents
      .filter((doc) => filterVehicleId === 'all' || idsMatch(doc.vehicleId, filterVehicleId))
      .map((doc) => ({
        doc,
        status: getDocumentStatus(doc, now),
        daysRemaining: getDaysRemaining(doc, now),
      }));
  }, [documents, filterVehicleId]);

  const counts = useMemo(
    () => ({
      all: entries.length,
      expiring: entries.filter((entry) => entry.status === 'expiring').length,
      active: entries.filter((entry) => entry.status === 'active').length,
      expired: entries.filter((entry) => entry.status === 'expired').length,
    }),
    [entries],
  );

  const visibleEntries =
    activeGroup === 'all' ? entries : entries.filter((entry) => entry.status === activeGroup);

  const resetForm = () => {
    setForm(emptyForm());
    setEditingId(null);
    setPhotos([]);
    setFormVehicleId('');
  };

  const startEdit = (doc: VehicleDocument) => {
    setEditingId(doc.id);
    setFormVehicleId(doc.vehicleId);
    setForm({
      type: doc.type,
      title: doc.title,
      provider: doc.provider ?? '',
      policyNumber: doc.policyNumber ?? '',
      issueDate: doc.issueDate ? new Date(doc.issueDate).toISOString().split('T')[0] : '',
      expiryDate: new Date(doc.expiryDate).toISOString().split('T')[0],
      cost: doc.cost !== undefined ? String(doc.cost) : '',
      notes: doc.notes ?? '',
    });
    setPhotos(doc.receiptPhotos ?? []);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePhotoChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const blob = await compressImage(file);
      const ref = await savePhotoLocal(blob);
      setPhotos((prev) => [...prev, ref]);
    } catch (error) {
      console.error('Document scan save error:', error);
      toast.error(t('documentsAttachScanFailed'));
    }
  };

  const removePhoto = async (id: string) => {
    setPhotos((prev) => prev.filter((photo) => photo.id !== id));
    try {
      await deletePhotoLocal(id);
    } catch (error) {
      console.error('Document scan delete error:', error);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!effectiveFormVehicleId) {
      toast.error(t('documentsAddVehicleFirst'));
      return;
    }

    try {
      setSaving(true);

      const title = form.title.trim();
      if (!title) {
        throw new ValidationError(t('documentsTitleRequired'));
      }
      if (!form.expiryDate) {
        throw new ValidationError(t('documentsExpiryRequired'));
      }
      const expiryDate = new Date(form.expiryDate);
      if (isNaN(expiryDate.getTime())) {
        throw new ValidationError(t('documentsExpiryInvalid'));
      }

      const payload = {
        vehicleId: effectiveFormVehicleId,
        type: form.type,
        title,
        expiryDate,
        currency,
        ...(form.provider.trim() && { provider: form.provider.trim() }),
        ...(form.policyNumber.trim() && { policyNumber: form.policyNumber.trim() }),
        ...(validateOptionalDate(form.issueDate) !== undefined && {
          issueDate: validateOptionalDate(form.issueDate),
        }),
        ...(validateCost(form.cost) !== undefined && { cost: validateCost(form.cost) }),
        ...(form.notes.trim() && { notes: form.notes.trim() }),
        ...(photos.length > 0 && { receiptPhotos: photos }),
      };

      if (editingId) {
        await updateDocument(editingId, payload);
        toast.success(t('documentsUpdated'));
      } else {
        await addDocument(payload);
        toast.success(t('documentsSaved'));
      }
      resetForm();
    } catch (error) {
      if (error instanceof ValidationError) {
        toast.error(error.message);
      } else {
        console.error('Document save error:', error);
        toast.error(t('documentsSaveFailed'));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (doc: VehicleDocument) => {
    if (!window.confirm(t('documentsDeleteConfirm').replace('{title}', doc.title))) return;
    try {
      if (doc.receiptPhotos?.length) {
        await Promise.all(doc.receiptPhotos.map((photo) => deletePhotoLocal(photo.id)));
      }
      await deleteDocument(doc.id);
      if (editingId === doc.id) resetForm();
      toast.success(t('documentsDeleted'));
    } catch (error) {
      console.error('Document delete error:', error);
      toast.error(t('documentsDeleteFailed'));
    }
  };

  const formatRemaining = (status: DocumentStatus, daysRemaining: number) => {
    if (status === 'expired') return t('documentsExpiredAgo').replace('{days}', String(Math.abs(daysRemaining)));
    if (daysRemaining === 0) return t('documentsExpiresToday');
    return t('documentsDaysLeft').replace('{days}', String(daysRemaining));
  };

  return (
    <div className="documents-page">
      <header className="documents-header">
        <Button
          variant="ghost"
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label="Back to dashboard"
        >
          ←
        </Button>
        <div>
          <h1>{t('documentsTitle')}</h1>
          <p>{t('documentsSubtitle')}</p>
        </div>
        <Select
          value={filterVehicleId}
          onChange={(event) => setFilterVehicleId(event.target.value)}
          aria-label={t('documentsFilterVehicle')}
        >
          <option value="all">{t('allVehicles')}</option>
          {vehicles.map((vehicle) => (
            <option key={vehicle.id} value={vehicle.id}>
              {vehicle.nickname}
            </option>
          ))}
        </Select>
      </header>

      {isLoading ? (
        <div className="documents-state">
          <div className="spinner"></div>
          <p>{t('documentsLoading')}</p>
        </div>
      ) : vehicles.length === 0 ? (
        <div className="documents-state">
          <div className="documents-empty-icon">📁</div>
          <h2>No vehicles yet</h2>
          <p>{t('documentsAddVehicleHint')}</p>
          <Button className="btn-primary" onClick={() => onNavigate('add-vehicle')}>
            Add Vehicle
          </Button>
        </div>
      ) : (
        <main className="documents-content">
          <section className="documents-summary" aria-label={t('documentsSummary')}>
            <DocumentStat label={t('documentsExpiringSoon')} value={counts.expiring} tone="expiring" />
            <DocumentStat label={t('documentsActive')} value={counts.active} tone="active" />
            <DocumentStat label={t('documentsExpired')} value={counts.expired} tone="expired" />
          </section>

          <section className="documents-layout">
            <form className="documents-form" onSubmit={handleSubmit}>
              <h2>{editingId ? t('documentsEdit') : t('documentsAdd')}</h2>

              <FormField id="doc-vehicle" label={t('vehicle')} className="form-group documents-form-field">
                <Select
                  id="doc-vehicle"
                  value={effectiveFormVehicleId}
                  onChange={(event) => setFormVehicleId(event.target.value)}
                >
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.nickname}
                    </option>
                  ))}
                </Select>
                              </FormField>

              <FormField id="doc-type" label={t('documentsType')} className="form-group documents-form-field">
                <Select
                  id="doc-type"
                  value={form.type}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      type: event.target.value as VehicleDocumentType,
                    }))
                  }
                >
                  {DOCUMENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {DOCUMENT_TYPE_META[type].icon} {DOCUMENT_TYPE_META[type].label}
                    </option>
                  ))}
                </Select>
                              </FormField>

              <FormField id="doc-title" label={t('documentsTitleLabel')} className="form-group documents-form-field">
                <input
                  id="doc-title"
                  type="text"
                  maxLength={80}
                  placeholder={t('documentsTitlePlaceholder')}
                  value={form.title}
                  onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                  required
                />
                              </FormField>

              <div className="documents-form-grid">
                <FormField id="doc-provider" label={t('documentsProvider')} className="form-group documents-form-field">
                  <input
                    id="doc-provider"
                    type="text"
                    maxLength={80}
                    value={form.provider}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, provider: event.target.value }))
                    }
                  />
                                  </FormField>
                <FormField id="doc-policy" label={t('documentsPolicyReference')} className="form-group documents-form-field">
                  <input
                    id="doc-policy"
                    type="text"
                    maxLength={60}
                    value={form.policyNumber}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, policyNumber: event.target.value }))
                    }
                  />
                                  </FormField>
                <FormField id="doc-issue" label={t('documentsIssueDate')} className="form-group documents-form-field">
                  <input
                    id="doc-issue"
                    type="date"
                    max={todayValue()}
                    value={form.issueDate}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, issueDate: event.target.value }))
                    }
                  />
                                  </FormField>
                <FormField id="doc-expiry" label={t('documentsExpiryDate')} className="form-group documents-form-field">
                  <input
                    id="doc-expiry"
                    type="date"
                    value={form.expiryDate}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, expiryDate: event.target.value }))
                    }
                    required
                  />
                                  </FormField>
                <FormField id="doc-cost" label={t('documentsCost')} className="form-group documents-form-field">
                  <input
                    id="doc-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.cost}
                    onChange={(event) => setForm((prev) => ({ ...prev, cost: event.target.value }))}
                  />
                                  </FormField>
              </div>

              <FormField id="doc-notes" label={t('documentsNotes')} className="form-group documents-form-field">
                <textarea
                  id="doc-notes"
                  value={form.notes}
                  maxLength={240}
                  onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))}
                />
                            </FormField>

              <div className="form-group">
                <label htmlFor="doc-scan">{t('documentsScanPhoto')}</label>
                <input id="doc-scan" type="file" accept="image/*" onChange={handlePhotoChange} />
                {photos.length > 0 && (
                  <div className="documents-photo-grid">
                    {photos.map((photo) => (
                      <div key={photo.id} className="documents-photo">
                        {photoUrls[photo.id] && (
                          <img src={photoUrls[photo.id]} alt="Document scan" />
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="documents-photo-remove"
                          onClick={() => removePhoto(photo.id)}
                          aria-label={t('documentsRemoveScan')}
                        >
                          ×
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="documents-form-actions">
                <Button className="btn-primary" type="submit" loading={saving}>
                  {saving ? t('saving') : editingId ? t('documentsUpdate') : t('documentsSave')}
                </Button>
                {editingId && (
                  <Button variant="secondary" className="btn-secondary" type="button" onClick={resetForm}>
                    {t('cancel')}
                  </Button>
                )}
              </div>
            </form>

            <section className="documents-list-section" aria-label={t('documentsTitle')}>
              <div className="documents-filters" aria-label={t('documentsFilters')}>
                {(
                  [
                    ['all', t('all'), counts.all],
                    ['expiring', t('documentsExpiringSoon'), counts.expiring],
                    ['active', t('documentsActive'), counts.active],
                    ['expired', t('documentsExpired'), counts.expired],
                  ] as const
                ).map(([group, label, count]) => (
                  <Button
                    key={group}
                    type="button"
                    variant="ghost"
                    className={`documents-filter ${activeGroup === group ? 'active' : ''}`}
                    aria-label={`${label} ${count}`}
                    aria-pressed={activeGroup === group}
                    onClick={() => setActiveGroup(group)}
                  >
                    {label}
                    <span>{count}</span>
                  </Button>
                ))}
              </div>

              {visibleEntries.length === 0 ? (
                <div className="documents-empty-list">
                  <p>
                    {counts.all === 0
                      ? t('documentsNoRecords')
                      : t('documentsNoRecordsInGroup')}
                  </p>
                </div>
              ) : (
                <div className="documents-row-list">
                  {visibleEntries.map(({ doc, status, daysRemaining }) => (
                    <article key={doc.id} className={`documents-row ${status}`}>
                      <div className="documents-row-icon">{DOCUMENT_TYPE_META[doc.type].icon}</div>
                      <div className="documents-row-main">
                        <span className={`documents-badge ${status}`}>
                          {formatRemaining(status, daysRemaining)}
                        </span>
                        <h3>{doc.title}</h3>
                        <p>
                          {vehicleName(doc.vehicleId)}
                          {doc.provider ? ` · ${doc.provider}` : ''}
                        </p>
                      </div>
                      <div className="documents-row-details">
                        <div>
                          <label>{t('documentsExpires')}</label>
                          <span>{formatDateShort(doc.expiryDate)}</span>
                        </div>
                        {doc.cost !== undefined && (
                          <div>
                            <label>{t('documentsCost')}</label>
                            <span>{formatCurrency(doc.cost, doc.currency ?? currency)}</span>
                          </div>
                        )}
                      </div>
                      <div className="documents-row-actions">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="btn-secondary-sm"
                          onClick={() => startEdit(doc)}
                        >
                          {t('documentsEditAction')}
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          className="documents-delete-btn"
                          onClick={() => handleDelete(doc)}
                          aria-label={`Delete ${doc.title}`}
                        >
                          {t('documentsDeleteAction')}
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </section>
        </main>
      )}
    </div>
  );
}

function DocumentStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: DocumentStatus;
}) {
  return (
    <div className={`documents-stat ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
