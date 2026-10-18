import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useCurrency } from '../hooks/useCurrency';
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
    vehicles.find((vehicle) => idsMatch(vehicle.id, vehicleId))?.nickname ?? 'Unknown vehicle';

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
      toast.error('Could not attach scan.');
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
      toast.error('Add a vehicle before logging documents.');
      return;
    }

    try {
      setSaving(true);

      const title = form.title.trim();
      if (!title) {
        throw new ValidationError('Please enter a document title.');
      }
      if (!form.expiryDate) {
        throw new ValidationError('Please enter an expiry date.');
      }
      const expiryDate = new Date(form.expiryDate);
      if (isNaN(expiryDate.getTime())) {
        throw new ValidationError('Please enter a valid expiry date.');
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
        toast.success('Document updated.');
      } else {
        await addDocument(payload);
        toast.success('Document saved.');
      }
      resetForm();
    } catch (error) {
      if (error instanceof ValidationError) {
        toast.error(error.message);
      } else {
        console.error('Document save error:', error);
        toast.error('Could not save document.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (doc: VehicleDocument) => {
    if (!window.confirm(`Delete "${doc.title}"?`)) return;
    try {
      if (doc.receiptPhotos?.length) {
        await Promise.all(doc.receiptPhotos.map((photo) => deletePhotoLocal(photo.id)));
      }
      await deleteDocument(doc.id);
      if (editingId === doc.id) resetForm();
      toast.success('Document deleted.');
    } catch (error) {
      console.error('Document delete error:', error);
      toast.error('Could not delete document.');
    }
  };

  const formatRemaining = (status: DocumentStatus, daysRemaining: number) => {
    if (status === 'expired') return `Expired ${Math.abs(daysRemaining)} days ago`;
    if (daysRemaining === 0) return 'Expires today';
    return `${daysRemaining} days left`;
  };

  return (
    <div className="documents-page">
      <header className="documents-header">
        <button
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label="Back to dashboard"
        >
          ←
        </button>
        <div>
          <h1>Vehicle Documents</h1>
          <p>Track insurance, registration, inspection and tax before they expire.</p>
        </div>
        <select
          value={filterVehicleId}
          onChange={(event) => setFilterVehicleId(event.target.value)}
          aria-label="Filter documents by vehicle"
        >
          <option value="all">All Vehicles</option>
          {vehicles.map((vehicle) => (
            <option key={vehicle.id} value={vehicle.id}>
              {vehicle.nickname}
            </option>
          ))}
        </select>
      </header>

      {isLoading ? (
        <div className="documents-state">
          <div className="spinner"></div>
          <p>Loading documents...</p>
        </div>
      ) : vehicles.length === 0 ? (
        <div className="documents-state">
          <div className="documents-empty-icon">📁</div>
          <h2>No vehicles yet</h2>
          <p>Add a vehicle before recording its documents.</p>
          <button className="btn-primary" onClick={() => onNavigate('add-vehicle')}>
            Add Vehicle
          </button>
        </div>
      ) : (
        <main className="documents-content">
          <section className="documents-summary" aria-label="Document summary">
            <DocumentStat label="Expiring Soon" value={counts.expiring} tone="expiring" />
            <DocumentStat label="Active" value={counts.active} tone="active" />
            <DocumentStat label="Expired" value={counts.expired} tone="expired" />
          </section>

          <section className="documents-layout">
            <form className="documents-form" onSubmit={handleSubmit}>
              <h2>{editingId ? 'Edit Document' : 'Add Document'}</h2>

              <div className="form-group">
                <label htmlFor="doc-vehicle">Vehicle</label>
                <select
                  id="doc-vehicle"
                  value={effectiveFormVehicleId}
                  onChange={(event) => setFormVehicleId(event.target.value)}
                >
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.nickname}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="doc-type">Type</label>
                <select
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
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="doc-title">Title</label>
                <input
                  id="doc-title"
                  type="text"
                  maxLength={80}
                  placeholder="e.g. Comprehensive Insurance"
                  value={form.title}
                  onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                  required
                />
              </div>

              <div className="documents-form-grid">
                <div className="form-group">
                  <label htmlFor="doc-provider">Provider</label>
                  <input
                    id="doc-provider"
                    type="text"
                    maxLength={80}
                    value={form.provider}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, provider: event.target.value }))
                    }
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="doc-policy">Policy / Ref #</label>
                  <input
                    id="doc-policy"
                    type="text"
                    maxLength={60}
                    value={form.policyNumber}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, policyNumber: event.target.value }))
                    }
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="doc-issue">Issue Date</label>
                  <input
                    id="doc-issue"
                    type="date"
                    max={todayValue()}
                    value={form.issueDate}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, issueDate: event.target.value }))
                    }
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="doc-expiry">Expiry Date</label>
                  <input
                    id="doc-expiry"
                    type="date"
                    value={form.expiryDate}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, expiryDate: event.target.value }))
                    }
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="doc-cost">Cost</label>
                  <input
                    id="doc-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.cost}
                    onChange={(event) => setForm((prev) => ({ ...prev, cost: event.target.value }))}
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="doc-notes">Notes</label>
                <textarea
                  id="doc-notes"
                  value={form.notes}
                  maxLength={240}
                  onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))}
                />
              </div>

              <div className="form-group">
                <label htmlFor="doc-scan">Scan / Photo</label>
                <input id="doc-scan" type="file" accept="image/*" onChange={handlePhotoChange} />
                {photos.length > 0 && (
                  <div className="documents-photo-grid">
                    {photos.map((photo) => (
                      <div key={photo.id} className="documents-photo">
                        {photoUrls[photo.id] && (
                          <img src={photoUrls[photo.id]} alt="Document scan" />
                        )}
                        <button
                          type="button"
                          className="documents-photo-remove"
                          onClick={() => removePhoto(photo.id)}
                          aria-label="Remove scan"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="documents-form-actions">
                <button className="btn-primary" type="submit" disabled={saving}>
                  {saving ? 'Saving...' : editingId ? 'Update Document' : 'Save Document'}
                </button>
                {editingId && (
                  <button className="btn-secondary" type="button" onClick={resetForm}>
                    Cancel
                  </button>
                )}
              </div>
            </form>

            <section className="documents-list-section" aria-label="Documents">
              <div className="documents-filters" aria-label="Document filters">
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
                    className={`documents-filter ${activeGroup === group ? 'active' : ''}`}
                    aria-label={`${label} ${count}`}
                    onClick={() => setActiveGroup(group)}
                  >
                    {label}
                    <span>{count}</span>
                  </button>
                ))}
              </div>

              {visibleEntries.length === 0 ? (
                <div className="documents-empty-list">
                  <p>
                    {counts.all === 0
                      ? 'No documents logged yet. Add one to start tracking renewals.'
                      : 'No documents in this group.'}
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
                          <label>Expires</label>
                          <span>{formatDateShort(doc.expiryDate)}</span>
                        </div>
                        {doc.cost !== undefined && (
                          <div>
                            <label>Cost</label>
                            <span>{formatCurrency(doc.cost, doc.currency ?? currency)}</span>
                          </div>
                        )}
                      </div>
                      <div className="documents-row-actions">
                        <button
                          type="button"
                          className="btn-secondary-sm"
                          onClick={() => startEdit(doc)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="documents-delete-btn"
                          onClick={() => handleDelete(doc)}
                          aria-label={`Delete ${doc.title}`}
                        >
                          Delete
                        </button>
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
