import {
  checkPhotoCap,
  canUploadPhoto,
  PHOTOS_PER_VEHICLE_CAP,
  TOTAL_BYTES_CAP,
  MAX_CLOUD_PHOTO_BYTES,
  compressImage,
  savePhotoLocal,
  getPhotoBlob,
  deletePhotoLocal,
  resolvePhotoUrl,
  uploadPhotoCloud,
  deletePhotoCloud,
  getPhotoCloudUrl,
} from './photoService';
import { MaintenanceRecord, User } from '../types';
import { receiptPhotosTable } from './localDb';
import { deleteObject, getBlob, ref, uploadBytes } from 'firebase/storage';
import { vi, describe, test, expect, beforeEach } from 'vitest';

vi.mock('./localDb', () => ({
  default: {
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => Promise<unknown>) => callback()),
  },
  receiptPhotosTable: {
    put: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('./firebase', () => ({ storage: {} }));
vi.mock('firebase/storage', () => ({
  deleteObject: vi.fn(),
  getBlob: vi.fn(),
  ref: vi.fn((_storage, path) => path),
  uploadBytes: vi.fn(),
}));

describe('Photo Service', () => {
  const mockUser: User = { uid: 'u1', email: 't@e.com', displayName: 'Test', photoURL: '' };

  describe('checkPhotoCap', () => {
    const mockRecords: MaintenanceRecord[] = [
      {
        id: 'r1',
        vehicleId: 'v1',
        userId: 'u1',
        reminderTypeId: 'oil-change',
        date: new Date(),
        odometer: 1000,
        receiptPhotos: [{ id: 'p1', size: 1024 * 1024 }],
        createdAt: new Date(),
      },
    ];

    test('should allow photo if caps are not reached', () => {
      const status = checkPhotoCap(mockRecords, 'v1', 1024);
      expect(status.allowed).toBe(true);
      expect(status.perVehicleCount).toBe(1);
      expect(status.totalBytes).toBe(1024 * 1024);
    });

    test('should handle records without photos', () => {
      const records: MaintenanceRecord[] = [{ ...mockRecords[0], receiptPhotos: undefined }];
      const status = checkPhotoCap(records, 'v1', 1024);
      expect(status.allowed).toBe(true);
      expect(status.perVehicleCount).toBe(0);
    });

    test('should reject if vehicle photo cap reached', () => {
      const manyPhotosRecords: MaintenanceRecord[] = [
        { ...mockRecords[0], receiptPhotos: Array(PHOTOS_PER_VEHICLE_CAP).fill({ id: 'p', size: 100 }) },
      ];
      const status = checkPhotoCap(manyPhotosRecords, 'v1', 100);
      expect(status.allowed).toBe(false);
      expect(status.reason).toBe('vehicle-cap');
    });

    test('should reject if total bytes cap reached', () => {
      const largePhotoRecords: MaintenanceRecord[] = [
        { ...mockRecords[0], receiptPhotos: [{ id: 'p_large', size: TOTAL_BYTES_CAP - 100 }] },
      ];
      const status = checkPhotoCap(largePhotoRecords, 'v1', 200);
      expect(status.allowed).toBe(false);
      expect(status.reason).toBe('total-cap');
    });

    test('should account for pending count and bytes', () => {
      const status = checkPhotoCap(mockRecords, 'v1', 100, PHOTOS_PER_VEHICLE_CAP - 1, 0);
      expect(status.allowed).toBe(false);
      expect(status.reason).toBe('vehicle-cap');
    });
  });

  describe('canUploadPhoto', () => {
    test('should delegate to checkPhotoCap', () => {
      const status = canUploadPhoto(mockUser, [], 'v1', 100);
      expect(status.allowed).toBe(true);
    });
  });

  describe('IndexedDB operations', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    test('savePhotoLocal should put to table', async () => {
      const blob = new Blob(['test'], { type: 'image/webp' });
      const ref = await savePhotoLocal(blob);
      expect(ref.id).toBeDefined();
      expect(ref.size).toBe(blob.size);
      expect(receiptPhotosTable.put).toHaveBeenCalled();
    });

    test('getPhotoBlob should return blob from table', async () => {
      const blob = new Blob(['test'], { type: 'image/webp' });
      (receiptPhotosTable.get as any).mockResolvedValue({ blob });
      const result = await getPhotoBlob('p1');
      expect(result).toBe(blob);
    });

    test('getPhotoBlob should return null if not found', async () => {
      (receiptPhotosTable.get as any).mockResolvedValue(null);
      const result = await getPhotoBlob('p1');
      expect(result).toBeNull();
    });

    test('deletePhotoLocal should delete from table', async () => {
      await deletePhotoLocal('p1');
      expect(receiptPhotosTable.delete).toHaveBeenCalledWith('p1');
    });
  });

  describe('Cloud Storage operations', () => {
    beforeEach(() => vi.clearAllMocks());

    test('uploads only compressed JPEG/WebP blobs to the owner-scoped path', async () => {
      const blob = new Blob(['receipt'], { type: 'image/webp' });
      await uploadPhotoCloud('u1', 'photo-1', blob);
      expect(ref).toHaveBeenCalledWith({}, 'users/u1/receiptPhotos/photo-1');
      expect(uploadBytes).toHaveBeenCalledWith('users/u1/receiptPhotos/photo-1', blob, {
        contentType: 'image/webp',
        customMetadata: { ownerUid: 'u1', photoId: 'photo-1' },
      });
    });

    test('rejects unsupported MIME types and oversized blobs before upload', async () => {
      await expect(uploadPhotoCloud('u1', 'p1', new Blob(['x'], { type: 'text/plain' })))
        .rejects.toThrow('WebP or JPEG');
      await expect(uploadPhotoCloud('u1', 'p2', new Blob([new Uint8Array(MAX_CLOUD_PHOTO_BYTES + 1)], { type: 'image/webp' })))
        .rejects.toThrow('between 1 byte');
      expect(uploadBytes).not.toHaveBeenCalled();
    });

    test('rejects path traversal photo IDs', async () => {
      await expect(uploadPhotoCloud('u1', '../other', new Blob(['x'], { type: 'image/webp' })))
        .rejects.toThrow('Invalid receipt photo');
    });

    test('deletes cloud objects idempotently when already missing', async () => {
      (deleteObject as any).mockRejectedValue({ code: 'storage/object-not-found' });
      await expect(deletePhotoCloud('u1', 'p1')).resolves.toBeUndefined();
    });

    test('rethrows cloud delete errors other than object-not-found', async () => {
      (deleteObject as any).mockRejectedValue(new Error('network'));
      await expect(deletePhotoCloud('u1', 'p1')).rejects.toThrow('network');
    });

    test('reads cloud photos through authenticated SDK and returns an object URL', async () => {
      const blob = new Blob(['receipt'], { type: 'image/webp' });
      (getBlob as any).mockResolvedValue(blob);
      globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:cloud-photo');
      await expect(getPhotoCloudUrl('u1', 'p1')).resolves.toBe('blob:cloud-photo');
    });

    test('resolvePhotoUrl falls back to cloud when local blob is absent', async () => {
      (receiptPhotosTable.get as any).mockResolvedValue(null);
      (getBlob as any).mockResolvedValue(new Blob(['receipt'], { type: 'image/webp' }));
      globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:cloud-photo');
      await expect(resolvePhotoUrl('p1', 'u1')).resolves.toEqual({
        url: 'blob:cloud-photo',
        isObjectUrl: true,
      });
    });

    test('resolvePhotoUrl rejects when no local blob and no signed-in user', async () => {
      (receiptPhotosTable.get as any).mockResolvedValue(null);
      await expect(resolvePhotoUrl('p1', null)).rejects.toThrow('not found');
    });
  });

  describe('compressImage', () => {
    test('should compress image using canvas', async () => {
      const mockImg = { width: 2000, height: 1000, onload: null, onerror: null, src: '' };
      globalThis.Image = vi.fn().mockImplementation(function () { return mockImg; }) as any;
      globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:url');
      globalThis.URL.revokeObjectURL = vi.fn();
      const mockCanvas = {
        width: 0,
        height: 0,
        getContext: vi.fn().mockReturnValue({ drawImage: vi.fn() }),
        toDataURL: vi.fn().mockReturnValue('data:image/webp;base64,'),
        toBlob: vi.fn().mockImplementation((cb) => cb(new Blob(['compressed']))),
      };
      globalThis.document.createElement = vi.fn().mockReturnValue(mockCanvas) as any;
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' });
      const compressPromise = compressImage(file);
      if (mockImg.onload) (mockImg as any).onload();
      const result = await compressPromise;
      expect(result).toBeInstanceOf(Blob);
      expect(mockCanvas.width).toBe(1600);
      expect(mockCanvas.height).toBe(800);
    });

    test('should throw if context unavailable', async () => {
      const mockImg = { width: 100, height: 100, onload: null, src: '' };
      globalThis.Image = vi.fn().mockImplementation(function () { return mockImg; }) as any;
      const mockCanvas = {
        getContext: vi.fn().mockReturnValue(null),
        toDataURL: vi.fn().mockReturnValue('data:image/webp;base64,'),
      };
      globalThis.document.createElement = vi.fn().mockReturnValue(mockCanvas) as any;
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' });
      const compressPromise = compressImage(file);
      if (mockImg.onload) (mockImg as any).onload();
      await expect(compressPromise).rejects.toThrow('Canvas 2d context unavailable');
    });

    test('should throw if toBlob returns null', async () => {
      const mockImg = { width: 100, height: 100, onload: null, src: '' };
      globalThis.Image = vi.fn().mockImplementation(function () { return mockImg; }) as any;
      const mockCanvas = {
        getContext: vi.fn().mockReturnValue({ drawImage: vi.fn() }),
        toDataURL: vi.fn().mockReturnValue('data:image/webp;base64,'),
        toBlob: vi.fn().mockImplementation((cb) => cb(null)),
      };
      globalThis.document.createElement = vi.fn().mockReturnValue(mockCanvas) as any;
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' });
      const compressPromise = compressImage(file);
      if (mockImg.onload) (mockImg as any).onload();
      await expect(compressPromise).rejects.toThrow('Canvas toBlob returned null');
    });

    test('should handle image load error', async () => {
      const mockImg = { width: 100, height: 100, onerror: null, src: '' };
      globalThis.Image = vi.fn().mockImplementation(function () { return mockImg; }) as any;
    });
  });
});
