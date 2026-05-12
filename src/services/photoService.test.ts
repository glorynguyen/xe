import { 
    checkPhotoCap, 
    canUploadPhoto, 
    PHOTOS_PER_VEHICLE_CAP, 
    TOTAL_BYTES_CAP, 
    compressImage,
    savePhotoLocal,
    getPhotoBlob,
    deletePhotoLocal,
    resolvePhotoUrl,
    uploadPhotoCloud,
    deletePhotoCloud,
    getPhotoCloudUrl
} from './photoService';
import { MaintenanceRecord, User } from '../types';
import { receiptPhotosTable } from './localDb';
import { vi, describe, test, expect, beforeEach } from 'vitest';

vi.mock('./localDb', () => ({
    receiptPhotosTable: {
        put: vi.fn(),
        get: vi.fn(),
        delete: vi.fn(),
    }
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
                receiptPhotos: [
                    { id: 'p1', size: 1024 * 1024 } // 1MB
                ],
                createdAt: new Date()
            }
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
            // Create records with many photos for v1
            const manyPhotosRecords: MaintenanceRecord[] = [
                {
                    ...mockRecords[0],
                    receiptPhotos: Array(PHOTOS_PER_VEHICLE_CAP).fill({ id: 'p', size: 100 })
                }
            ];

            const status = checkPhotoCap(manyPhotosRecords, 'v1', 100);
            expect(status.allowed).toBe(false);
            expect(status.reason).toBe('vehicle-cap');
        });

        test('should reject if total bytes cap reached', () => {
            const largePhotoRecords: MaintenanceRecord[] = [
                {
                    ...mockRecords[0],
                    receiptPhotos: [
                        { id: 'p_large', size: TOTAL_BYTES_CAP - 100 }
                    ]
                }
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

    describe('resolvePhotoUrl', () => {
        beforeEach(() => {
            vi.clearAllMocks();
            globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:url');
        });

        test('should return object URL if blob exists', async () => {
            const blob = new Blob(['test']);
            (receiptPhotosTable.get as any).mockResolvedValue({ blob });
            const result = await resolvePhotoUrl('p1', 'u1');
            expect(result.url).toBe('blob:url');
            expect(result.isObjectUrl).toBe(true);
        });

        test('should throw if blob missing', async () => {
            (receiptPhotosTable.get as any).mockResolvedValue(null);
            await expect(resolvePhotoUrl('p1', 'u1')).rejects.toThrow('Photo p1 not found');
        });
    });

    describe('Cloud placeholders', () => {
        test('uploadPhotoCloud should be no-op', async () => {
            await expect(uploadPhotoCloud('u1', 'p1', new Blob())).resolves.toBeUndefined();
        });

        test('deletePhotoCloud should be no-op', async () => {
            await expect(deletePhotoCloud('u1', 'p1')).resolves.toBeUndefined();
        });

        test('getPhotoCloudUrl should throw', async () => {
            await expect(getPhotoCloudUrl('u1', 'p1')).rejects.toThrow('Cloud storage not yet enabled');
        });
    });

    describe('compressImage', () => {
        test('should compress image using canvas', async () => {
            // Mocking Image and Canvas is complex in JSDOM, but we can mock the basics
            const mockImg = { width: 2000, height: 1000, onload: null, onerror: null, src: '' };
            globalThis.Image = vi.fn().mockImplementation(function() { return mockImg; }) as any;
            
            globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:url');
            globalThis.URL.revokeObjectURL = vi.fn();

            const mockCanvas = {
                width: 0,
                height: 0,
                getContext: vi.fn().mockReturnValue({
                    drawImage: vi.fn()
                }),
                toDataURL: vi.fn().mockReturnValue('data:image/webp;base64,'),
                toBlob: vi.fn().mockImplementation((cb) => cb(new Blob(['compressed'])))
            };
            globalThis.document.createElement = vi.fn().mockReturnValue(mockCanvas) as any;

            const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' });
            
            const compressPromise = compressImage(file);
            
            // Trigger onload manually
            if (mockImg.onload) (mockImg as any).onload();

            const result = await compressPromise;
            expect(result).toBeInstanceOf(Blob);
            expect(mockCanvas.width).toBe(1600); // MAX_DIMENSION
            expect(mockCanvas.height).toBe(800); // scaled
        });

        test('should throw if context unavailable', async () => {
            const mockImg = { width: 100, height: 100, onload: null, src: '' };
            globalThis.Image = vi.fn().mockImplementation(function() { return mockImg; }) as any;
            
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
            globalThis.Image = vi.fn().mockImplementation(function() { return mockImg; }) as any;
            
            const mockCanvas = {
                getContext: vi.fn().mockReturnValue({ drawImage: vi.fn() }),
                toDataURL: vi.fn().mockReturnValue('data:image/webp;base64,'),
                toBlob: vi.fn().mockImplementation((cb) => cb(null))
            };
            globalThis.document.createElement = vi.fn().mockReturnValue(mockCanvas) as any;

            const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' });
            const compressPromise = compressImage(file);
            if (mockImg.onload) (mockImg as any).onload();

            await expect(compressPromise).rejects.toThrow('Canvas toBlob returned null');
        });

        test('should handle image load error', async () => {
            const mockImg = { width: 100, height: 100, onerror: null, src: '' };
            globalThis.Image = vi.fn().mockImplementation(function() { return mockImg; }) as any;
        });
    });
});

