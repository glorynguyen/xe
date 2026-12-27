import { withIndexedDbMutationLock } from './indexedDbCoordination';
import { receiptPhotosTable } from './localDb';
import { MaintenanceRecord, ReceiptPhotoRef, AuthUser } from '../types';
import { idsMatch } from '../utils/id';

// v1 soft-cap thresholds for free users.
export const PHOTOS_PER_VEHICLE_CAP = 50;
export const TOTAL_BYTES_CAP = 200 * 1024 * 1024; // 200 MB

// Compression target — webp at quality 0.6 with max 1600px on the long edge.
// Receipts are mostly text + a logo; this preserves legibility at ~150KB.
const TARGET_QUALITY = 0.6;
const MAX_DIMENSION = 1600;

function loadImage(file: File | Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image'));
    };
    img.src = url;
  });
}

export async function compressImage(file: File): Promise<Blob> {
  const img = await loadImage(file);

  let { width, height } = img;
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    const scale = MAX_DIMENSION / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2d context unavailable');
  ctx.drawImage(img, 0, 0, width, height);

  const mimeType = canvas.toDataURL('image/webp').startsWith('data:image/webp')
    ? 'image/webp'
    : 'image/jpeg';

  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Canvas toBlob returned null'))),
      mimeType,
      TARGET_QUALITY,
    );
  });

  return blob;
}

export async function savePhotoLocal(blob: Blob): Promise<ReceiptPhotoRef> {
  const id = crypto.randomUUID();
  const ref: ReceiptPhotoRef = { id, size: blob.size };
  await withIndexedDbMutationLock(() => receiptPhotosTable.put({
    id,
    blob,
    size: blob.size,
    createdAt: new Date(),
  }));
  return ref;
}

export async function getPhotoBlob(id: string): Promise<Blob | null> {
  const row = await receiptPhotosTable.get(id);
  return row?.blob ?? null;
}

export async function deletePhotoLocal(id: string): Promise<void> {
  await withIndexedDbMutationLock(() => receiptPhotosTable.delete(id));
}

export async function uploadPhotoCloud(_uid: string, _photoId: string, _blob: Blob): Promise<void> {
  // v2: Cloud storage not yet enabled. Photos are local-only for now.
  // This is a no-op; photos stay in IndexedDB until premium tier launches.
}

export async function deletePhotoCloud(_uid: string, _photoId: string): Promise<void> {
  // v2: Cloud storage not yet enabled. No-op.
}

export async function getPhotoCloudUrl(_uid: string, _photoId: string): Promise<string> {
  throw new Error('Cloud storage not yet enabled. Use local blob only.');
}

// Resolve a photo for display from local IndexedDB.
// v1 is local-only; v2 will add cloud fallback.
export async function resolvePhotoUrl(
  photoId: string,
  _uid: string | null,
): Promise<{ url: string; isObjectUrl: boolean }> {
  const blob = await getPhotoBlob(photoId);
  if (blob) {
    return { url: URL.createObjectURL(blob), isObjectUrl: true };
  }
  throw new Error(`Photo ${photoId} not found in local storage`);
}

export interface CapStatus {
  allowed: boolean;
  reason?: 'vehicle-cap' | 'total-cap';
  perVehicleCount: number;
  totalBytes: number;
}

// Pure check — caller passes in current records and the vehicle being added to.
// We deliberately compute from existing records rather than a counter doc:
// it's truthful even if photos failed to upload, and there's no extra read.
// pendingCount / pendingBytes represent photos already accepted in the current
// batch but not yet persisted, so cap checks remain accurate across multi-file uploads.
export function checkPhotoCap(
  records: MaintenanceRecord[],
  vehicleId: string,
  newPhotoBytes: number,
  pendingCount = 0,
  pendingBytes = 0,
): CapStatus {
  let perVehicleCount = 0;
  let totalBytes = 0;

  for (const record of records) {
    const photos = record.receiptPhotos ?? [];
    for (const p of photos) {
      totalBytes += p.size;
      if (idsMatch(record.vehicleId, vehicleId)) perVehicleCount += 1;
    }
  }

  if (perVehicleCount + pendingCount + 1 > PHOTOS_PER_VEHICLE_CAP) {
    return { allowed: false, reason: 'vehicle-cap', perVehicleCount, totalBytes };
  }
  if (totalBytes + pendingBytes + newPhotoBytes > TOTAL_BYTES_CAP) {
    return { allowed: false, reason: 'total-cap', perVehicleCount, totalBytes };
  }
  return { allowed: true, perVehicleCount, totalBytes };
}

// Single seam for v2 (premium tier). Today this just calls checkPhotoCap;
// later this becomes the entitlement check (free vs premium).
export function canUploadPhoto(
  _user: AuthUser | null,
  records: MaintenanceRecord[],
  vehicleId: string,
  newPhotoBytes: number,
  pendingCount = 0,
  pendingBytes = 0,
): CapStatus {
  return checkPhotoCap(records, vehicleId, newPhotoBytes, pendingCount, pendingBytes);
}
