import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { ReceiptPhotoRef } from '../types';
import {
  canUploadPhoto,
  compressImage,
  resolvePhotoUrl,
  savePhotoLocal,
} from '../services/photoService';
import '../styles/ReceiptPhotoUploader.css';

interface ReceiptPhotoUploaderProps {
  vehicleId: string;
  photos: ReceiptPhotoRef[];
  onChange: (next: ReceiptPhotoRef[]) => void;
  onCapHit: (reason: 'vehicle-cap' | 'total-cap') => void;
  disabled?: boolean;
  readOnly?: boolean;
}

interface ThumbnailState {
  url: string;
  isObjectUrl: boolean;
  ownerUid: string | null;
}

export default function ReceiptPhotoUploader({
  vehicleId,
  photos,
  onChange,
  onCapHit,
  disabled,
  readOnly,
}: ReceiptPhotoUploaderProps) {
  const { user } = useAuth();
  const { maintenanceRecords } = useMaintenanceRecords();
  const [thumbnails, setThumbnails] = useState<Record<string, ThumbnailState>>({});
  const [busy, setBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const allCreatedUrls = useRef<Set<string>>(new Set());

  // Resolve thumbnails from local IndexedDB first, then authenticated cloud storage.
  useEffect(() => {
    let cancelled = false;
    const ownerUid = user?.uid ?? null;

    (async () => {
      const next: Record<string, ThumbnailState> = {};
      for (const photo of photos) {
        const cached = thumbnails[photo.id];
        if (cached?.ownerUid === ownerUid) {
          next[photo.id] = cached;
          continue;
        }
        if (cached?.isObjectUrl) {
          URL.revokeObjectURL(cached.url);
          allCreatedUrls.current.delete(cached.url);
        }

        try {
          const resolved = await resolvePhotoUrl(photo.id, ownerUid);
          if (cancelled) {
            if (resolved.isObjectUrl) URL.revokeObjectURL(resolved.url);
            return;
          }
          next[photo.id] = { ...resolved, ownerUid };
          if (resolved.isObjectUrl) allCreatedUrls.current.add(resolved.url);
        } catch {
          // Keep the existing placeholder when neither local nor cloud data is available.
          if (cancelled) return;
        }
      }
      if (!cancelled) setThumbnails(next);
    })();

    return () => {
      cancelled = true;
    };
    // thumbnails is intentionally a cache lookup, not an effect trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos, user?.uid]);

  useEffect(() => {
    const urls = allCreatedUrls.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      const newRefs: ReceiptPhotoRef[] = [];
      let pendingCount = 0;
      let pendingBytes = 0;
      for (const file of Array.from(files)) {
        if (!file.type.startsWith('image/')) {
          toast.error(`${file.name} is not an image`);
          continue;
        }

        const blob = await compressImage(file);

        const cap = canUploadPhoto(
          user,
          maintenanceRecords,
          vehicleId,
          blob.size,
          pendingCount,
          pendingBytes,
        );
        if (!cap.allowed) {
          onCapHit(cap.reason!);
          break;
        }

        const ref = await savePhotoLocal(blob);
        newRefs.push(ref);
        pendingCount += 1;
        pendingBytes += blob.size;
      }
      if (newRefs.length > 0) onChange([...photos, ...newRefs]);
    } catch (err) {
      console.error('Photo upload error', err);
      toast.error('Failed to attach photo');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (photoId: string) => {
    // Keep the blob until the owning Maintenance Record mutation is persisted.
    // The provider records the upload/delete intent atomically with that mutation.
    onChange(photos.filter((p) => p.id !== photoId));
    setThumbnails((prev) => {
      const copy = { ...prev };
      const t = copy[photoId];
      if (t?.isObjectUrl) {
        URL.revokeObjectURL(t.url);
        allCreatedUrls.current.delete(t.url);
      }
      delete copy[photoId];
      return copy;
    });
  };

  const closePreview = () => {
    setPreviewUrl(null);
    setZoomLevel(1);
  };

  return (
    <div className="receipt-uploader">
      {previewUrl && (
        <div className="photo-preview-modal" onClick={closePreview}>
          <button
            type="button"
            className="photo-preview-close"
            onClick={closePreview}
            aria-label="Close photo preview"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>

          <div className="photo-preview-content" onClick={(e) => e.stopPropagation()}>
            <img
              src={previewUrl}
              alt="Receipt Preview"
              className="photo-preview-image"
              style={{ transform: `scale(${zoomLevel})` }}
            />
          </div>

          <div className="photo-preview-controls" onClick={(e) => e.stopPropagation()}>
            <button
              className="photo-preview-btn"
              onClick={() => setZoomLevel(Math.max(1, zoomLevel - 0.5))}
            >
              −
            </button>
            <button className="photo-preview-btn" onClick={() => setZoomLevel(1)}>
              ⟲
            </button>
            <button
              className="photo-preview-btn"
              onClick={() => setZoomLevel(Math.min(4, zoomLevel + 0.5))}
            >
              +
            </button>
          </div>
        </div>
      )}

      <div className="receipt-thumbs">
        {photos.map((photo) => {
          const thumb = thumbnails[photo.id];
          return (
            <div key={photo.id} className="receipt-thumb">
              {thumb ? (
                <img
                  src={thumb.url}
                  alt="Receipt"
                  onClick={() => setPreviewUrl(thumb.url)}
                  style={{ cursor: 'pointer' }}
                />
              ) : (
                <div className="receipt-thumb-placeholder">…</div>
              )}
              {!readOnly && (
                <button
                  type="button"
                  className="receipt-thumb-remove"
                  onClick={() => handleRemove(photo.id)}
                  aria-label="Remove photo"
                  disabled={disabled || busy}
                >
                  ✕
                </button>
              )}
            </div>
          );
        })}
        {!readOnly && (
          <label className={`receipt-add ${disabled || busy ? 'disabled' : ''}`}>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              onChange={(e) => {
                void handleFiles(e.target.files);
                e.target.value = '';
              }}
              disabled={disabled || busy}
            />
            <svg
              className="receipt-add-icon"
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
              <circle cx="9" cy="9" r="2" />
              <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
            </svg>
            <span className="receipt-add-label">{busy ? 'Saving…' : 'Add photo'}</span>
          </label>
        )}
      </div>
      {!readOnly && (
        <small className="receipt-uploader-hint">
          Photos compress to ~150KB. Stored locally on this device.
        </small>
      )}
    </div>
  );
}
