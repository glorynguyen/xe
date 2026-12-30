import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentUser: { uid: 'u1' } as { uid: string } | null,
  sessionGeneration: 1,
  claim: vi.fn(),
  complete: vi.fn(),
  fail: vi.fn(),
  release: vi.fn(),
  reconcile: vi.fn(),
  cloudClaim: vi.fn(),
  cloudComplete: vi.fn(),
  cloudFail: vi.fn(),
  getBlob: vi.fn(),
  upload: vi.fn(),
  deleteCloud: vi.fn(),
  deleteLocal: vi.fn(),
}));

vi.mock('./firebase', () => ({ auth: { get currentUser() { return mocks.currentUser; } } }));
vi.mock('./authSession', () => ({ getAuthSessionGeneration: () => mocks.sessionGeneration }));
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
  releaseReceiptPhotoJob: mocks.release,
}));
vi.mock('./receiptPhotoIntentReconciliation', () => ({
  reconcileReceiptPhotoIntents: mocks.reconcile,
}));
vi.mock('./firestoreReceiptPhotoIntentLifecycle', () => ({
  claimFirestoreReceiptPhotoIntent: mocks.cloudClaim,
  completeFirestoreReceiptPhotoIntent: mocks.cloudComplete,
  failFirestoreReceiptPhotoIntent: mocks.cloudFail,
}));

import { processReceiptPhotoJobs } from './receiptPhotoWorker';

const uploadJob = {
  id: 1, jobId: 'job-1', userId: 'u1', photoId: 'photo-1',
  action: 'upload' as const, status: 'inFlight' as const,
  attemptCount: 1, createdAt: new Date(), claimToken: 'local-lease-token',
};
const cloudLease = {
  jobId: 'job-1', userId: 'u1', claimToken: 'cloud-lease-token', attemptCount: 1,
};
const cloudClaimed = { outcome: 'claimed' as const, claim: cloudLease };

describe('cloud-gated dormant receipt photo worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentUser = { uid: 'u1' };
    mocks.sessionGeneration = 1;
    mocks.reconcile.mockResolvedValue({ imported: 0 });
    mocks.claim.mockResolvedValue([uploadJob]);
    mocks.cloudClaim.mockResolvedValue(cloudClaimed);
    mocks.cloudComplete.mockResolvedValue(true);
    mocks.cloudFail.mockResolvedValue(true);
    mocks.complete.mockResolvedValue(true);
    mocks.fail.mockResolvedValue(true);
    mocks.release.mockResolvedValue(true);
    mocks.getBlob.mockResolvedValue(new Blob(['photo'], { type: 'image/webp' }));
    // clearAllMocks preserves implementations; reset per-test behavior changed by
    // earlier failure-path tests so later tests exercise the intended success path.
    mocks.upload.mockResolvedValue(undefined);
  });

  test('continues through bounded reconciliation pages without an unbounded scan', async () => {
    mocks.reconcile
      .mockResolvedValueOnce({ imported: 0, hasMore: true, nextCursor: 'page-cursor' })
      .mockResolvedValueOnce({ imported: 0, hasMore: false });
    mocks.claim.mockResolvedValue([]);
    const result = await processReceiptPhotoJobs('u1');
    expect(result.hasMoreReconciliation).toBe(false);
    expect(mocks.reconcile).toHaveBeenNthCalledWith(1, 'u1', 100, undefined, expect.any(Function));
    expect(mocks.reconcile).toHaveBeenNthCalledWith(2, 'u1', 100, 'page-cursor', expect.any(Function));
  });

  test('retains a reconciliation cursor across bounded worker passes', async () => {
    mocks.reconcile.mockResolvedValue({ imported: 0, hasMore: true, nextCursor: 'resume-cursor' });
    mocks.claim.mockResolvedValue([]);
    const first = await processReceiptPhotoJobs('u1');
    expect(first.hasMoreReconciliation).toBe(true);
    expect(mocks.reconcile).toHaveBeenNthCalledWith(5, 'u1', 100, 'resume-cursor', expect.any(Function));

    mocks.reconcile.mockResolvedValueOnce({ imported: 0, hasMore: false });
    const second = await processReceiptPhotoJobs('u1');
    expect(second.hasMoreReconciliation).toBe(false);
    expect(mocks.reconcile).toHaveBeenNthCalledWith(6, 'u1', 100, 'resume-cursor', expect.any(Function));
  });

  test('refuses to claim jobs for a non-current account', async () => {
    mocks.currentUser = { uid: 'u2' };
    await expect(processReceiptPhotoJobs('u1')).rejects.toThrow('matching authenticated account');
    expect(mocks.reconcile).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  test('requires a cloud lease and keeps cloud/local fencing tokens separate', async () => {
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 1, cloudClaimed: 1, completed: 1, failed: 0, skipped: 0, stale: 0, hasMoreReconciliation: false,
    });
    expect(mocks.cloudClaim).toHaveBeenCalledWith('u1', 'job-1', expect.any(Date), expect.any(Function));
    expect(mocks.upload).toHaveBeenCalledWith('u1', 'photo-1', expect.any(Blob));
    expect(mocks.cloudComplete).toHaveBeenCalledWith(cloudLease, expect.any(Function));
    expect(mocks.complete).toHaveBeenCalledWith('job-1', 'local-lease-token', expect.any(Date), expect.any(Function));
    expect(mocks.cloudComplete.mock.calls[0][0].claimToken).not.toBe('local-lease-token');
  });

  test('releases local work without consuming retry when another device owns the cloud lease', async () => {
    mocks.cloudClaim.mockResolvedValue({ outcome: 'skipped' });
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 1, cloudClaimed: 0, completed: 0, failed: 0, skipped: 1, stale: 0, hasMoreReconciliation: false,
    });
    const releaseAt = mocks.release.mock.calls[0][2] as Date;
    expect(releaseAt.getTime()).toBeGreaterThan(Date.now());
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  test('defers the released local job to the cloud retry time instead of re-polling', async () => {
    const notBefore = new Date('2026-12-27T02:00:00Z');
    mocks.cloudClaim.mockResolvedValue({ outcome: 'skipped', notBefore });
    await expect(processReceiptPhotoJobs('u1')).resolves.toMatchObject({ skipped: 1, stale: 0 });
    expect(mocks.release).toHaveBeenCalledWith('job-1', 'local-lease-token', notBefore, expect.any(Function));
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  test('a failed cloud claim refunds the lease and does not abort the remaining batch', async () => {
    const secondJob = { ...uploadJob, id: 2, jobId: 'job-2', photoId: 'photo-2' };
    mocks.claim.mockResolvedValue([uploadJob, secondJob]);
    mocks.cloudClaim
      .mockRejectedValueOnce(new Error('firestore unavailable'))
      .mockResolvedValue({
        outcome: 'claimed',
        claim: { ...cloudLease, jobId: 'job-2' },
      });
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 2, cloudClaimed: 1, completed: 1, failed: 0, skipped: 1, stale: 0, hasMoreReconciliation: false,
    });
    expect(mocks.release).toHaveBeenCalledWith('job-1', 'local-lease-token', expect.any(Date), expect.any(Function));
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.upload).toHaveBeenCalledWith('u1', 'photo-2', expect.any(Blob));
    expect(mocks.complete).toHaveBeenCalledWith('job-2', 'local-lease-token', expect.any(Date), expect.any(Function));
  });

  test('does not acknowledge or clean local data after an account switch during cloud acknowledgement', async () => {
    mocks.claim.mockResolvedValue([{ ...uploadJob, action: 'delete' }]);
    mocks.cloudComplete.mockImplementationOnce(async () => {
      mocks.currentUser = { uid: 'u2' };
      return true;
    });
    await expect(processReceiptPhotoJobs('u1')).resolves.toMatchObject({ stale: 1, completed: 0 });
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.deleteLocal).not.toHaveBeenCalled();
  });

  test('blocks an upload permanently when its local blob is missing in both queues', async () => {
    mocks.getBlob.mockResolvedValue(null);
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 1, cloudClaimed: 1, completed: 0, failed: 1, skipped: 0, stale: 0, hasMoreReconciliation: false,
    });
    expect(mocks.cloudFail).toHaveBeenCalledWith(
      cloudLease, expect.objectContaining({ name: 'MissingReceiptPhotoBlobError' }),
      expect.any(Date), true, expect.any(Function),
    );
    expect(mocks.fail).toHaveBeenCalledWith(
      'job-1', 'local-lease-token', expect.objectContaining({ name: 'MissingReceiptPhotoBlobError' }),
      expect.any(Date), true, expect.any(Function),
    );
  });

  test('deletes the local blob only after cloud delete and both cloud/local acknowledgements', async () => {
    mocks.claim.mockResolvedValue([{ ...uploadJob, action: 'delete' }]);
    await processReceiptPhotoJobs('u1');
    expect(mocks.deleteCloud).toHaveBeenCalledWith('u1', 'photo-1');
    expect(mocks.deleteLocal).toHaveBeenCalledWith('photo-1', expect.any(Function));
    expect(mocks.cloudComplete).toHaveBeenCalledWith(cloudLease, expect.any(Function));
    expect(mocks.complete).toHaveBeenCalledWith('job-1', 'local-lease-token', expect.any(Date), expect.any(Function));
    expect(mocks.deleteLocal.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.cloudComplete.mock.invocationCallOrder[0],
    );
    expect(mocks.deleteLocal.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.complete.mock.invocationCallOrder[0],
    );
  });

  test('does not acknowledge or clean local data after account switch during cloud delete', async () => {
    mocks.claim.mockResolvedValue([{ ...uploadJob, action: 'delete' }]);
    mocks.deleteCloud.mockImplementation(async () => { mocks.currentUser = { uid: 'u2' }; });
    await expect(processReceiptPhotoJobs('u1')).resolves.toEqual({
      claimed: 1, cloudClaimed: 1, completed: 0, failed: 0, skipped: 0, stale: 1, hasMoreReconciliation: false,
    });
    expect(mocks.deleteLocal).not.toHaveBeenCalled();
    expect(mocks.cloudComplete).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  test('does not acknowledge local failure if cloud failure acknowledgement is uncertain', async () => {
    mocks.upload.mockRejectedValue(new Error('network unavailable'));
    mocks.cloudFail.mockRejectedValue(new Error('cloud acknowledgement timeout'));
    await expect(processReceiptPhotoJobs('u1')).resolves.toMatchObject({ stale: 1, failed: 0 });
    expect(mocks.fail).not.toHaveBeenCalled();
  });

  test('retries transient storage failures in both queues with their respective lease tokens', async () => {
    mocks.upload.mockRejectedValue(new Error('network unavailable'));
    await expect(processReceiptPhotoJobs('u1')).resolves.toMatchObject({ failed: 1, stale: 0 });
    expect(mocks.cloudFail).toHaveBeenCalledWith(
      cloudLease, expect.objectContaining({ message: 'network unavailable' }),
      expect.any(Date), false, expect.any(Function),
    );
    expect(mocks.fail).toHaveBeenCalledWith(
      'job-1', 'local-lease-token', expect.objectContaining({ message: 'network unavailable' }),
      expect.any(Date), false, expect.any(Function),
    );
  });

  test('does not locally acknowledge when cloud completion loses its lease', async () => {
    mocks.cloudComplete.mockImplementation(async () => false);
    const result = await processReceiptPhotoJobs('u1');
    expect(mocks.cloudComplete).toHaveBeenCalledWith(cloudLease, expect.any(Function));
    expect(result).toMatchObject({ stale: 1, completed: 0 });
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  test('does not acknowledge an upload when the authenticated account changes while Storage is in flight', async () => {
    let finishUpload!: () => void;
    mocks.upload.mockImplementationOnce(() => new Promise<void>((resolve) => { finishUpload = resolve; }));

    const processing = processReceiptPhotoJobs('u1');
    await vi.waitFor(() => expect(mocks.upload).toHaveBeenCalledWith('u1', 'photo-1', expect.any(Blob)));

    // Storage path is fixed to the original owner, but a stale session must not
    // acknowledge either queue after the app has switched accounts.
    mocks.currentUser = { uid: 'u2' };
    finishUpload();

    await expect(processing).resolves.toMatchObject({ stale: 1, completed: 0 });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.cloudComplete).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.cloudFail).not.toHaveBeenCalled();
  });

  test('does not acknowledge a photo upload when the same UID starts a new auth session', async () => {
    let finishUpload!: () => void;
    mocks.upload.mockImplementationOnce(() => new Promise<void>((resolve) => { finishUpload = resolve; }));

    const processing = processReceiptPhotoJobs('u1');
    await vi.waitFor(() => expect(mocks.upload).toHaveBeenCalledWith('u1', 'photo-1', expect.any(Blob)));

    // UID remains unchanged; only the AuthContext session generation advances.
    mocks.sessionGeneration += 1;
    finishUpload();

    await expect(processing).resolves.toMatchObject({ stale: 1, completed: 0 });
    expect(mocks.cloudComplete).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.cloudFail).not.toHaveBeenCalled();
    expect(mocks.fail).not.toHaveBeenCalled();
  });

  test('replays the same upload identity after Storage succeeds but cloud acknowledgement is ambiguous', async () => {
    mocks.cloudComplete.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const first = await processReceiptPhotoJobs('u1');
    expect(first).toMatchObject({ stale: 1, completed: 0 });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.complete).not.toHaveBeenCalled();

    const second = await processReceiptPhotoJobs('u1');
    expect(second).toMatchObject({ completed: 1, stale: 0 });
    expect(mocks.cloudClaim).toHaveBeenCalledTimes(2);
    expect(mocks.cloudClaim).toHaveBeenNthCalledWith(1, 'u1', 'job-1', expect.any(Date), expect.any(Function));
    expect(mocks.cloudClaim).toHaveBeenNthCalledWith(2, 'u1', 'job-1', expect.any(Date), expect.any(Function));
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(mocks.upload.mock.calls[0]).toEqual(mocks.upload.mock.calls[1]);
    expect(mocks.cloudComplete).toHaveBeenCalledTimes(2);
    expect(mocks.complete).toHaveBeenCalledTimes(1);
  });

  test('fails closed when a persisted photo job belongs to another account', async () => {
    mocks.claim.mockResolvedValue([{ ...uploadJob, userId: 'u2' }]);

    await expect(processReceiptPhotoJobs('u1')).resolves.toMatchObject({
      claimed: 1, cloudClaimed: 1, failed: 1, stale: 0,
    });

    expect(mocks.getBlob).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.cloudFail).toHaveBeenCalledWith(
      cloudLease, expect.any(Error), expect.any(Date), false, expect.any(Function),
    );
    expect(mocks.fail).toHaveBeenCalledWith(
      'job-1', 'local-lease-token', expect.any(Error), expect.any(Date), false, expect.any(Function),
    );
  });

  test('fails closed for an unsupported persisted photo job action', async () => {
    mocks.claim.mockResolvedValue([{ ...uploadJob, action: 'archive' as any }]);

    await expect(processReceiptPhotoJobs('u1')).resolves.toMatchObject({
      claimed: 1, cloudClaimed: 1, failed: 1, stale: 0,
    });

    expect(mocks.getBlob).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.deleteCloud).not.toHaveBeenCalled();
    expect(mocks.cloudFail).toHaveBeenCalledWith(
      cloudLease, expect.objectContaining({ message: 'Unsupported receipt photo job action.' }),
      expect.any(Date), false, expect.any(Function),
    );
    expect(mocks.fail).toHaveBeenCalledWith(
      'job-1', 'local-lease-token', expect.objectContaining({ message: 'Unsupported receipt photo job action.' }),
      expect.any(Date), false, expect.any(Function),
    );
  });

  test('does not update local retry state when the cloud failure acknowledgement is rejected', async () => {
    mocks.upload.mockRejectedValue(new Error('temporary upload failure'));
    mocks.cloudFail.mockResolvedValue(false);

    await expect(processReceiptPhotoJobs('u1')).resolves.toMatchObject({
      failed: 0, stale: 1,
    });

    expect(mocks.cloudFail).toHaveBeenCalledTimes(1);
    expect(mocks.fail).not.toHaveBeenCalled();
  });

  test('counts a rejected local failure acknowledgement as stale after cloud failure is accepted', async () => {
    mocks.upload.mockRejectedValue(new Error('temporary upload failure'));
    mocks.fail.mockResolvedValue(false);

    await expect(processReceiptPhotoJobs('u1')).resolves.toMatchObject({
      failed: 0, stale: 1,
    });

    expect(mocks.cloudFail).toHaveBeenCalledTimes(1);
    expect(mocks.fail).toHaveBeenCalledWith(
      'job-1', 'local-lease-token', expect.any(Error), expect.any(Date), false, expect.any(Function),
    );
  });

});
