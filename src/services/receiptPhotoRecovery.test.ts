import { beforeEach, describe, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => {
  let jobs: Array<Record<string, any>> = [];
  let photos: Array<Record<string, any>> = [];
  const jobsTable = {
    where: vi.fn((field: string) => ({
      equals: (value: unknown) => ({
        toArray: async () => jobs.filter((row) => row[field] === value).map((row) => ({ ...row })),
        first: async () => {
          const row = jobs.find((item) => item[field] === value);
          return row ? { ...row } : undefined;
        },
      }),
    })),
    update: vi.fn(async (id: number, changes: Record<string, any>) => {
      const index = jobs.findIndex((row) => row.id === id);
      if (index < 0) return 0;
      jobs[index] = { ...jobs[index], ...changes };
      return 1;
    }),
  };
  const photosTable = {
    get: vi.fn(async (id: string) => photos.find((row) => row.id === id)),
  };
  const db = {
    transaction: async (_mode: string, _tables: unknown[], callback: () => unknown) => callback(),
  };
  return {
    jobsTable, photosTable, db,
    reset: () => {
      jobs = [{
        id: 1, jobId: 'job-upload', userId: 'u1', photoId: 'photo-1',
        action: 'upload', status: 'blocked', attemptCount: 8,
        createdAt: new Date('2026-12-27T00:00:00Z'), lastError: 'missing local blob',
        claimToken: 'expired', leaseExpiresAt: new Date(),
      }, {
        id: 2, jobId: 'job-delete', userId: 'u1', photoId: 'photo-2',
        action: 'delete', status: 'blocked', attemptCount: 8,
        createdAt: new Date('2026-12-27T00:01:00Z'), lastError: 'network',
      }, {
        id: 3, jobId: 'other-account', userId: 'u2', photoId: 'photo-3',
        action: 'delete', status: 'blocked', attemptCount: 8,
        createdAt: new Date('2026-12-27T00:02:00Z'),
      }];
      photos = [];
      vi.clearAllMocks();
    },
    addPhoto: (photo: Record<string, any>) => photos.push(photo),
    rows: () => jobs,
  };
});

const authState = vi.hoisted(() => ({ currentUser: { uid: 'u1' } as { uid: string } | null }));
vi.mock('./firebase', () => ({ auth: { get currentUser() { return authState.currentUser; } } }));
vi.mock('./localDb', () => ({
  default: state.db,
  receiptPhotoJobsTable: state.jobsTable,
  receiptPhotosTable: state.photosTable,
}));
vi.mock('./indexedDbCoordination', () => ({
  withIndexedDbMutationLock: (operation: () => Promise<unknown>) => operation(),
}));

import { listBlockedReceiptPhotoJobs, retryBlockedReceiptPhotoJob } from './receiptPhotoRecovery';

describe('receipt photo blocked-job recovery', () => {
  beforeEach(() => {
    state.reset();
    authState.currentUser = { uid: 'u1' };
  });

  test('lists blocked jobs for the active account only, without exposing blobs', async () => {
    const jobs = await listBlockedReceiptPhotoJobs('u1');
    expect(jobs.map((job) => job.jobId)).toEqual(['job-upload', 'job-delete']);
    expect(jobs[0]).not.toHaveProperty('userId');
    expect(jobs[0]).not.toHaveProperty('claimToken');
  });

  test('requires the matching authenticated account', async () => {
    authState.currentUser = { uid: 'u2' };
    await expect(listBlockedReceiptPhotoJobs('u1')).rejects.toThrow('matching authenticated account');
    await expect(retryBlockedReceiptPhotoJob('u1', 'job-delete')).rejects.toThrow(
      'matching authenticated account',
    );
  });

  test('does not requeue an upload while its local blob is missing', async () => {
    await expect(retryBlockedReceiptPhotoJob('u1', 'job-upload')).resolves.toEqual({
      status: 'missing-blob',
    });
    expect(state.rows()[0]).toMatchObject({ status: 'blocked', attemptCount: 8 });
  });

  test('requeues an upload only after its local blob is restored', async () => {
    state.addPhoto({ id: 'photo-1', blob: new Blob(['restored']) });
    const now = new Date('2026-12-27T01:00:00Z');
    await expect(retryBlockedReceiptPhotoJob('u1', 'job-upload', now)).resolves.toEqual({
      status: 'requeued',
    });
    expect(state.rows()[0]).toMatchObject({
      status: 'pending', attemptCount: 0, nextAttemptAt: now,
      claimToken: undefined, leaseExpiresAt: undefined, lastError: undefined,
    });
  });

  test('allows retrying idempotent cloud deletes without a local blob', async () => {
    await expect(retryBlockedReceiptPhotoJob('u1', 'job-delete')).resolves.toEqual({
      status: 'requeued',
    });
    expect(state.rows()[1]).toMatchObject({ status: 'pending', attemptCount: 0 });
  });

  test('does not expose or mutate another account job', async () => {
    await expect(retryBlockedReceiptPhotoJob('u1', 'other-account')).resolves.toEqual({
      status: 'not-found',
    });
    expect(state.rows()[2]).toMatchObject({ status: 'blocked', userId: 'u2' });
  });

  test('only retries blocked jobs', async () => {
    state.rows()[1].status = 'pending';
    await expect(retryBlockedReceiptPhotoJob('u1', 'job-delete')).resolves.toEqual({
      status: 'not-blocked',
    });
  });
});
