import { describe, expect, it } from 'vitest';
import { OfflineSyncReferenceModel } from './offlineSyncReferenceModel';

describe('OfflineSyncReferenceModel', () => {
  it('fences an acknowledgement from an earlier session, including same-UID re-login', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-1', entityKey: 'vehicle:1', value: 'local', revision: 1 });
    expect(model.claim('op-1', 'claim-old', 100, 50)).toBe(true);

    model.setSession('account-a');
    expect(model.acknowledge('op-1', 'claim-old', 110)).toBe(false);
    expect(model.getOperation('op-1')?.status).toBe('claimed');
    expect(model.hasRemoteEffect('op-1')).toBe(false);
  });

  it('rejects cross-account claims and acknowledgements after an account switch', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-a', entityKey: 'vehicle:1', value: 'A', revision: 1 });
    expect(model.claim('op-a', 'claim-a', 100, 50)).toBe(true);

    model.setSession('account-b');
    expect(model.claim('op-a', 'claim-b', 110, 50)).toBe(false);
    expect(model.acknowledge('op-a', 'claim-a', 110)).toBe(false);
    expect(model.hasRemoteEffect('op-a')).toBe(false);
  });

  it('requires dependencies to be acknowledged before a child can be claimed', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'vehicle-create', entityKey: 'vehicle:1', value: 'vehicle', revision: 1 });
    model.enqueue({
      operationId: 'document-create',
      entityKey: 'document:1',
      value: 'document',
      revision: 1,
      dependencies: ['vehicle-create'],
    });

    expect(model.claim('document-create', 'child-claim', 100, 50)).toBe(false);
    expect(model.claim('vehicle-create', 'parent-claim', 100, 50)).toBe(true);
    expect(model.acknowledge('vehicle-create', 'parent-claim', 101)).toBe(true);
    expect(model.claim('document-create', 'child-claim', 102, 50)).toBe(true);
    expect(model.acknowledge('document-create', 'child-claim', 103)).toBe(true);
    expect(() => model.assertInvariants()).not.toThrow();
  });

  it('allows a new claim after lease expiry but fences the old token', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-1', entityKey: 'fuel:1', value: 10, revision: 1 });
    expect(model.claim('op-1', 'old-token', 100, 10)).toBe(true);
    expect(model.claim('op-1', 'new-token', 111, 10)).toBe(true);
    expect(model.acknowledge('op-1', 'old-token', 112)).toBe(false);
    expect(model.acknowledge('op-1', 'new-token', 112)).toBe(true);
    expect(model.hasRemoteEffect('op-1')).toBe(true);
  });

  it('does not let an incomplete, foreign, stale or pre-delete snapshot replace local state', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({
      operationId: 'delete-vehicle',
      entityKey: 'vehicle:1',
      value: 'deleted',
      revision: 3,
      deleted: true,
    });

    expect(model.applySnapshot({
      uid: 'account-a', entityKey: 'vehicle:1', value: 'old-active',
      revision: 2, deleted: false, complete: true,
    })).toBe(false);
    expect(model.applySnapshot({
      uid: 'account-b', entityKey: 'vehicle:1', value: 'foreign',
      revision: 9, complete: true,
    })).toBe(false);
    expect(model.applySnapshot({
      uid: 'account-a', entityKey: 'vehicle:1', value: 'partial',
      revision: 4, complete: true,
    })).toBe(false);
    expect(model.getEntity('vehicle:1')).toMatchObject({
      uid: 'account-a', value: 'deleted', revision: 3, deleted: true,
    });
  });

  it('makes retries idempotent for one operation ID', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-1', entityKey: 'part:1', value: 5, revision: 1 });
    expect(model.claim('op-1', 'token', 10, 100)).toBe(true);
    expect(model.acknowledge('op-1', 'token', 11)).toBe(true);
    expect(model.acknowledge('op-1', 'token', 12)).toBe(true);
    expect(model.hasRemoteEffect('op-1')).toBe(true);
    expect(() => model.assertInvariants()).not.toThrow();
  });
});
