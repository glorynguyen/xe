import { withIndexedDbMutationLock } from './indexedDbCoordination';
import localDb, { receiptPhotosTable } from './localDb';
import { MaintenanceRecord, ReceiptPhotoRef, AuthUser } from '../types';
import { idsMatch } from '../utils/id';
import { deleteObject, getBlob, ref, uploadBytes } from 'firebase/storage';
import { storage } from './firebase';

// v1 soft-cap thresholds for free users.
export const PHOTOS_PER_VEHICLE_CAP = 50;
export const TOTAL_BYTES_CAP = 200 * 1024 * 1024; // 200 MB
export const MAX_CLOUD_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB per object

// Compression target — webp at quality 0.6 with max 1600px on the long edge.
const TARGET_QUALITY = 0.6;
const MAX_DIMENSION = 1600;
const ALLOWED_CLOUD_MIME_TYPES = new Set(['image/webp', 'image/jpeg']);

function getCloudPhotoRef(uid: string, photoId: string) {
  if (!uid || uid.includes('/') || !photoId || !/^[A-Za-z0-9_-]{1,128}$/.test(photoId)) {
    throw new Error('Invalid receipt photo owner or ID.');
  }
  return ref(storage, `users/${uid}/receiptPhotos/${photoId}`);
}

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

export async function deletePhotoLocal(id: string, isSessionCurrent?: () => boolean): Promise<void> {
  await withIndexedDbMutationLock(async () => {
    if (isSessionCurrent && !isSessionCurrent()) return;
    await localDb.transaction('rw', [receiptPhotosTable], async () => {
      if (isSessionCurrent && !isSessionCurrent()) return;
      await receiptPhotosTable.delete(id);
      if (isSessionCurrent && !isSessionCurrent()) {
        throw new Error('Receipt photo cleanup was fenced by an auth session change.');
      }
    });
  });
}

/**
 * Uploads one compressed receipt image to the authenticated owner's private path.
 * The Storage Rules independently enforce ownership, MIME type and size.
 */
export async function uploadPhotoCloud(uid: string, photoId: string, blob: Blob): Promise<void> {
  if (!ALLOWED_CLOUD_MIME_TYPES.has(blob.type)) {
    throw new Error('Receipt photos must be WebP or JPEG images.');
  }
  if (blob.size <= 0 || blob.size > MAX_CLOUD_PHOTO_BYTES) {
    throw new Error(`Receipt photos must be between 1 byte and ${MAX_CLOUD_PHOTO_BYTES} bytes.`);
  }

  await uploadBytes(getCloudPhotoRef(uid, photoId), blob, {
    contentType: blob.type,
    customMetadata: { ownerUid: uid, photoId },
  });
}

/** Deletes a cloud object; a missing object is already in the desired state. */
export async function deletePhotoCloud(uid: string, photoId: string): Promise<void> {
  try {
    await deleteObject(getCloudPhotoRef(uid, photoId));
  } catch (error) {
    if ((error as { code?: string })?.code !== 'storage/object-not-found') throw error;
  }
}

/**
 * Reads through the authenticated Storage SDK and returns a temporary object URL.
 * Avoids exposing long-lived Firebase download-token URLs to the UI.
 * The caller must revoke the returned URL when it is no longer needed.
 */
export async function getPhotoCloudUrl(uid: string, photoId: string): Promise<string> {
  const blob = await getBlob(getCloudPhotoRef(uid, photoId));
  return URL.createObjectURL(blob);
}

// Resolve a photo from local IndexedDB first, then private cloud storage.
export async function resolvePhotoUrl(
  photoId: string,
  uid: string | null,
): Promise<{ url: string; isObjectUrl: boolean }> {
  const blob = await getPhotoBlob(photoId);
  if (blob) {
    return { url: URL.createObjectURL(blob), isObjectUrl: true };
  }
  if (uid) {
    return { url: await getPhotoCloudUrl(uid, photoId), isObjectUrl: true };
  }
  throw new Error(`Photo ${photoId} not found in local storage or authenticated cloud storage`);
}

export interface CapStatus {
  allowed: boolean;
  reason?: 'vehicle-cap' | 'total-cap';
  perVehicleCount: number;
  totalBytes: number;
}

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
