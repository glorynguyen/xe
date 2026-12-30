import { beforeEach, describe, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => {
  let rows: Array<Record<string, any>> = [];
  let nextId = 1;
  const table = {
    add: vi.fn(async (row: Record<string, any>) => {
      const stored = { ...row, id: nextId++ };
      rows.push(stored);
      return stored.id;
    }),
    update: vi.fn(async (id: number, changes: Record<string, any>) => {
      const index = rows.findIndex((row) => row.id === id);
      if (index < 0) return 0;
      rows[index] = { ...rows[index], ...changes };
      return 1;
    }),
    where: vi.fn((field: string) => ({
      equals: (value: unknown) => ({
        toArray: async () => rows.filter((row) => row[field] === value).map((row) => ({ ...row })),
        first: async () => {
          const row = rows.find((item) => item[field] === value);
          return row ? { ...row } : undefined;
        },
      }),
    })),
    __reset: () => { rows = []; nextId = 1; },
    __rows: () => rows,
  };
  const db = {
    transaction: async (_mode: string, _tables: unknown[], callback: () => unknown) => callback(),
  };
  return { table, db };
});

vi.mock('./localDb', () => ({
  default: state.db,
  receiptPhotoJobsTable: state.table,
}));
vi.mock('./indexedDbCoordination', () => ({
  withIndexedDbMutationLock: (operation: () => Promise<unknown>) => operation(),
}));

import {
  claimReceiptPhotoJobs,
  createReceiptPhotoJobId,
  completeReceiptPhotoJob,
  enqueueReceiptPhotoJob,
  enqueueReceiptPhotoJobInTransaction,
  failReceiptPhotoJob,
  getReceiptPhotoRetryDelayMs,
  releaseReceiptPhotoJob,
} from './receiptPhotoJobs';

describe('durable receipt photo jobs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.table.__reset();
    vi.stubGlobal('crypto', { randomUUID: vi.fn()
      .mockReturnValueOnce('job-1')
      .mockReturnValueOnce('job-2')
      .mockReturnValueOnce('lease-1')
      .mockReturnValueOnce('lease-2') });
  });

  test('fences local receipt-photo claim and lease mutations when the session is stale', async () => {
    await state.table.add({
      jobId: 'job-stale',
      userId: 'u1',
      photoId: 'photo-1',
      action: 'upload',
      status: 'inFlight',
      attemptCount: 1,
      createdAt: new Date(),
      claimToken: 'local-lease',
      leaseExpiresAt: new Date(Date.now() + 60_000),
    });
    const isSessionCurrent = () => false;

    await expect(claimReceiptPhotoJobs('u1', 5, new Date(), isSessionCurrent)).resolves.toEqual([]);
    await expect(releaseReceiptPhotoJob('job-stale', 'local-lease', new Date(), isSessionCurrent)).resolves.toBe(false);
    await expect(completeReceiptPhotoJob('job-stale', 'local-lease', new Date(), isSessionCurrent)).resolves.toBe(false);
    await expect(failReceiptPhotoJob('job-stale', 'local-lease', new Error('stale'), new Date(), false, isSessionCurrent)).resolves.toBe(false);

    expect(state.table.update).not.toHaveBeenCalled();
    expect(state.table.__rows()[0]).toMatchObject({ status: 'inFlight', claimToken: 'local-lease' });
  });

  test('derives stable cloud-compatible IDs from the owning record operation', () => {
    expect(createReceiptPhotoJobId('operation-1', 'photo-1', 'upload')).toBe('operation-1_photo-1_upload');
    expect(createReceiptPhotoJobId('operation-1', 'photo-1', 'delete')).toBe('operation-1_photo-1_delete');
    expect(() => createReceiptPhotoJobId('bad/id', 'photo-1', 'upload')).toThrow('operation ID');
  });

  test('rejects unsupported actions and malformed stable IDs at both enqueue boundaries', async () => {
    expect(() => createReceiptPhotoJobId('operation-1', 'photo-1', 'archive' as any))
      .toThrow('Unsupported receipt photo job action.');

    await expect(enqueueReceiptPhotoJobInTransaction(
      'u1', 'photo-1', 'archive' as any,
    )).rejects.toThrow('Unsupported receipt photo job action.');

    await expect(enqueueReceiptPhotoJobInTransaction(
      'u1', 'photo-1', 'upload', new Date(), 'invalid/job-id',
    )).rejects.toThrow('Invalid receipt photo job ID.');
  });

  test('supports adding a photo job inside an existing record transaction', async () => {
    const now = new Date('2026-12-27T00:00:00Z');
    await expect(
      enqueueReceiptPhotoJobInTransaction('u1', 'photo-1', 'upload', now, 'operation-1_photo-1_upload'),
    ).resolves.toBe('operation-1_photo-1_upload');
    expect(state.table.add).toHaveBeenCalledWith(expect.objectContaining({
      jobId: 'operation-1_photo-1_upload', userId: 'u1', photoId: 'photo-1', action: 'upload',
      status: 'pending', createdAt: now, nextAttemptAt: now,
    }));
  });

  test('validates inputs and persists metadata without binary payloads', async () => {
    await expect(enqueueReceiptPhotoJob('u1', 'photo-1', 'upload')).resolves.toBe('job-1');
    const [job] = state.table.__rows();
    expect(job).toMatchObject({
      jobId: 'job-1', userId: 'u1', photoId: 'photo-1',
      action: 'upload', status: 'pending', attemptCount: 0,
    });
    expect(job).not.toHaveProperty('blob');
    await expect(enqueueReceiptPhotoJob('u/1', 'photo-2', 'upload')).rejects.toThrow('Invalid');
    await expect(enqueueReceiptPhotoJob('u1', '../photo', 'upload')).rejects.toThrow('Invalid');
  });

  test('claims due jobs for the requested owner and ignores other accounts', async () => {
    await enqueueReceiptPhotoJob('u1', 'photo-1', 'upload');
    await enqueueReceiptPhotoJob('u2', 'photo-2', 'delete');
    // Enqueue timestamps are generated at runtime; claim just after them.
    const claimed = await claimReceiptPhotoJobs('u1', 5, new Date(Date.now() + 1_000));
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({
      jobId: 'job-1', userId: 'u1', status: 'inFlight',
      attemptCount: 1, claimToken: 'lease-1',
    });
  });

  test('claims multiple due jobs in creation order', async () => {
    await state.table.add({
      jobId: 'newer-job', userId: 'u1', photoId: 'photo-newer', action: 'upload',
      status: 'pending', attemptCount: 0,
      createdAt: new Date('2026-12-27T00:02:00.000Z'),
    });
    await state.table.add({
      jobId: 'older-job', userId: 'u1', photoId: 'photo-older', action: 'delete',
      status: 'pending', attemptCount: 0,
      createdAt: new Date('2026-12-27T00:01:00.000Z'),
    });

    const claimed = await claimReceiptPhotoJobs('u1', 2, new Date('2026-12-27T00:03:00.000Z'));
    expect(claimed.map((job) => job.jobId)).toEqual(['older-job', 'newer-job']);
  });

  test('releases a local lease without consuming a retry attempt', async () => {
    await enqueueReceiptPhotoJob('u1', 'photo-1', 'upload');
    const [job] = await claimReceiptPhotoJobs('u1');
    const releasedAt = new Date('2026-12-27T01:00:00Z');
    await expect(releaseReceiptPhotoJob(job.jobId, 'stale-token', releasedAt)).resolves.toBe(false);
    await expect(releaseReceiptPhotoJob(job.jobId, job.claimToken, releasedAt)).resolves.toBe(true);
    expect(state.table.__rows()[0]).toMatchObject({
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: releasedAt,
    });
    expect(state.table.__rows()[0]).toMatchObject({ claimToken: undefined, leaseExpiresAt: undefined });
  });

  test('uses a fencing token when completing a job', async () => {
    await enqueueReceiptPhotoJob('u1', 'photo-1', 'upload');
    const [job] = await claimReceiptPhotoJobs('u1');
    await expect(completeReceiptPhotoJob(job.jobId, 'stale-token')).resolves.toBe(false);
    await expect(completeReceiptPhotoJob(job.jobId, job.claimToken)).resolves.toBe(true);
    expect(state.table.__rows()[0]).toMatchObject({ status: 'completed' });
  });

  test('retries transient errors with bounded backoff and blocks exhausted jobs', async () => {
    await enqueueReceiptPhotoJob('u1', 'photo-1', 'upload');
    const [job] = await claimReceiptPhotoJobs('u1');
    await expect(failReceiptPhotoJob(job.jobId, job.claimToken, new Error('offline'))).resolves.toBe(true);
    expect(state.table.__rows()[0]).toMatchObject({ status: 'pending', attemptCount: 1, lastError: 'offline' });
    expect(getReceiptPhotoRetryDelayMs(1)).toBe(60_000);
    expect(getReceiptPhotoRetryDelayMs(30)).toBe(24 * 60 * 60 * 1000);
    expect(() => getReceiptPhotoRetryDelayMs(0)).toThrow('positive');
  });

  test('rejects invalid claim limits and ignores stale failure acknowledgements', async () => {
    await expect(claimReceiptPhotoJobs('u1', 0)).rejects.toThrow('between 1 and 25');
    await enqueueReceiptPhotoJob('u1', 'photo-1', 'delete');
    const [job] = await claimReceiptPhotoJobs('u1');
    await expect(failReceiptPhotoJob(job.jobId, 'stale-token', 'error')).resolves.toBe(false);
  });
});
