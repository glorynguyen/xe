import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentUser: { uid: 'u1' } as { uid: string } | null,
  claim: vi.fn(),
  complete: vi.fn(),
  fail: vi.fn(),
  getBlob: vi.fn(),
  upload: vi.fn(),
  deleteCloud: vi.fn(),
  deleteLocal: vi.fn(),
}));

vi.mock('./firebase', () => ({ auth: { get currentUser() { return mocks.currentUser; } } }));
vi.mock('./photoService', () => ({
  getPhotoBlob: mocks.getBlob,
  uploadPhotoCloud: mocks.upload,
  deletePhotoCloud: mocks.deleteCloud,
  deletePhotoLocal: mocks.deleteLocal,
}));
vi.mock('./receiptPhotoJobs', () => ({
  claimReceiptPhotoJobs: mocks.claim,
  completeReceiptPhotoJob: mocks.complete,
  failReceiptPhotoJob: mocks.fail,
}));

import { processReceiptPhotoJobs } from './receiptPhotoWorker';

const uploadJob = {
  id: 1, jobId: 'job-1', userId: 'u1', photoId: 'photo-1',
  action: 'upload' as const, status: 'inFlight' as const,
  attemptCount: 1, createdAt: new Date(), claimToken: 'lease-1',
};

describe('dormant receipt photo worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentUser = { uid: 'u1' };
    mocks.claim.mockResolvedValue([uploadJob]);
    mocks.complete.mockResolvedValue(true);
    mocks.fail.mockResolvedValue(true);
    mocks.getBlob.mockResolvedValue(new Blob(['photo'], { type: 'image/webp' }));
  });

  test('refuses to claim jobs for a non-current account', async () => {
    mocks.currentUser = { uid: 'u2' };
    await expect(processReceiptPhotoJobs('u1')).rejects.toThrow('matching authenticated account');
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  test('uploads only the active account photo and acknowledges its fenced lease', async () => {
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 1, completed: 1, failed: 0, stale: 0,
    });
    expect(mocks.getBlob).toHaveBeenCalledWith('photo-1');
    expect(mocks.upload).toHaveBeenCalledWith('u1', 'photo-1', expect.any(Blob));
    expect(mocks.complete).toHaveBeenCalledWith('job-1', 'lease-1');
    expect(mocks.deleteLocal).not.toHaveBeenCalled();
  });

  test('blocks an upload permanently when its local blob is missing', async () => {
    mocks.getBlob.mockResolvedValue(null);
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 1, completed: 0, failed: 1, stale: 0,
    });
    expect(mocks.fail).toHaveBeenCalledWith(
      'job-1', 'lease-1', expect.objectContaining({ name: 'MissingReceiptPhotoBlobError' }),
      expect.any(Date), true,
    );
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  test('deletes the local blob only after cloud delete succeeds', async () => {
    mocks.claim.mockResolvedValue([{ ...uploadJob, action: 'delete' }]);
    await processReceiptPhotoJobs('u1');
    expect(mocks.deleteCloud).toHaveBeenCalledWith('u1', 'photo-1');
    expect(mocks.deleteLocal).toHaveBeenCalledWith('photo-1');
    expect(mocks.complete).toHaveBeenCalledWith('job-1', 'lease-1');
  });

  test('does not acknowledge or clean local data after account switch during cloud delete', async () => {
    mocks.claim.mockResolvedValue([{ ...uploadJob, action: 'delete' }]);
    mocks.deleteCloud.mockImplementation(async () => { mocks.currentUser = { uid: 'u2' }; });
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 1, completed: 0, failed: 0, stale: 1,
    });
    expect(mocks.deleteLocal).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  test('retries transient upload failures through the durable queue', async () => {
    mocks.upload.mockRejectedValue(new Error('network unavailable'));
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 1, completed: 0, failed: 1, stale: 0,
    });
    expect(mocks.fail).toHaveBeenCalledWith(
      'job-1', 'lease-1', expect.objectContaining({ message: 'network unavailable' }),
      expect.any(Date), false,
    );
  });
});
