import { describe, expect, it } from 'vitest';
import { OfflineSyncReferenceModel } from './offlineSyncReferenceModel';

describe('OfflineSyncReferenceModel', () => {
  it('fences an acknowledgement from an earlier session, including same-UID re-login', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-1', entityKey: 'vehicle:1', value: 'local', revision: 1 });
    expect(model.claim('op-1', 'claim-old', 100, 50)).toBe(true);
    expect(model.beginRequest('op-1', 'request-old', 'claim-old', 110)).toBe(true);

    model.setSession('account-a');
    expect(model.acknowledge('op-1', 'request-old', 'claim-old', 111)).toBe(false);
    expect(model.getOperation('op-1')?.status).toBe('claimed');
    expect(model.hasRemoteEffect('op-1')).toBe(false);
  });

  it('models remote commit followed by a lost response and idempotent retry after lease expiry', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-ambiguous', entityKey: 'vehicle:1', value: 'saved', revision: 1 });
    expect(model.claim('op-ambiguous', 'old-claim', 100, 10)).toBe(true);
    expect(model.beginRequest('op-ambiguous', 'request-1', 'old-claim', 101)).toBe(true);

    // Firestore committed, but the client never received the response/ack.
    expect(model.commitRequest('request-1', 105)).toBe('committed');
    expect(model.getOperation('op-ambiguous')?.status).toBe('claimed');
    expect(model.hasRemoteEffect('op-ambiguous')).toBe(true);

    expect(model.claim('op-ambiguous', 'new-claim', 111, 20)).toBe(true);
    expect(model.beginRequest('op-ambiguous', 'request-2', 'new-claim', 112)).toBe(true);
    expect(model.commitRequest('request-2', 113)).toBe('duplicate');
    expect(model.getRemoteEffectCount('op-ambiguous')).toBe(1);
    expect(model.acknowledge('op-ambiguous', 'request-2', 'new-claim', 114)).toBe(true);
    expect(model.acknowledge('op-ambiguous', 'request-1', 'old-claim', 115)).toBe(false);
    expect(model.getOperation('op-ambiguous')?.status).toBe('acknowledged');
    expect(() => model.assertInvariants()).not.toThrow();
  });

  it('allows an in-flight remote commit after lease expiry but rejects its stale local acknowledgement', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-1', entityKey: 'fuel:1', value: 10, revision: 1 });
    expect(model.claim('op-1', 'old-token', 100, 10)).toBe(true);
    expect(model.beginRequest('op-1', 'request-old', 'old-token', 105)).toBe(true);
    expect(model.claim('op-1', 'new-token', 111, 20)).toBe(true);
    expect(model.commitRequest('request-old', 112)).toBe('committed');
    expect(model.acknowledge('op-1', 'request-old', 'old-token', 113)).toBe(false);
    expect(model.beginRequest('op-1', 'request-new', 'new-token', 114)).toBe(true);
    expect(model.commitRequest('request-new', 115)).toBe('duplicate');
    expect(model.acknowledge('op-1', 'request-new', 'new-token', 116)).toBe(true);
  });

  it('rejects cross-account claims and acknowledgements after an account switch', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-a', entityKey: 'vehicle:1', value: 'A', revision: 1 });
    expect(model.claim('op-a', 'claim-a', 100, 50)).toBe(true);
    expect(model.beginRequest('op-a', 'request-a', 'claim-a', 101)).toBe(true);
    model.setSession('account-b');
    expect(model.claim('op-a', 'claim-b', 110, 50)).toBe(false);
    expect(model.commitRequest('request-a', 111)).toBe('committed');
    expect(model.acknowledge('op-a', 'request-a', 'claim-a', 112)).toBe(false);
    expect(model.hasRemoteEffect('op-a')).toBe(true);
    expect(() => model.assertInvariants()).not.toThrow();
  });

  it('requires dependencies to be remotely committed and locally acknowledged before dispatching a child', () => {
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
    expect(model.beginRequest('vehicle-create', 'parent-request', 'parent-claim', 101)).toBe(true);
    expect(model.commitRequest('parent-request', 102)).toBe('committed');
    expect(model.claim('document-create', 'child-claim', 103, 50)).toBe(false);
    expect(model.acknowledge('vehicle-create', 'parent-request', 'parent-claim', 104)).toBe(true);
    expect(model.claim('document-create', 'child-claim', 105, 50)).toBe(true);
    expect(model.beginRequest('document-create', 'child-request', 'child-claim', 106)).toBe(true);
    expect(model.commitRequest('child-request', 107)).toBe('committed');
    expect(model.acknowledge('document-create', 'child-request', 'child-claim', 108)).toBe(true);
    expect(() => model.assertInvariants()).not.toThrow();
  });

  it('rejects duplicate in-flight request IDs and invalid lease claims', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    model.enqueue({ operationId: 'op-1', entityKey: 'part:1', value: { quantity: 5 }, revision: 1 });
    expect(model.claim('op-1', 'token', 10, 100)).toBe(true);
    expect(model.beginRequest('op-1', 'request-1', 'token', 11)).toBe(true);
    expect(model.commitRequest('request-1', 12)).toBe('committed');
    expect(model.getRemoteReceipt('op-1')?.payloadFingerprint).toContain('quantity');
    expect(model.beginRequest('op-1', 'request-1', 'token', 13)).toBe(false);
    expect(model.claim('op-1', 'invalid', 13, 0)).toBe(false);
    expect(model.commitRequest('missing-request', 13)).toBe('rejected');
  });

  it('protects pending local writes and tombstones from stale or incomplete snapshots', () => {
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

  it('drains more than one bounded batch without losing sequence order', () => {
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    for (let index = 1; index <= 27; index += 1) {
      model.enqueue({ operationId: `op-${index}`, entityKey: `fuel:${index}`, value: index, revision: 1 });
    }
    const first = model.drainableOperationIds(10);
    expect(first).toEqual(Array.from({ length: 10 }, (_, index) => `op-${index + 1}`));
    first.forEach((id, index) => {
      const token = `token-${id}`;
      const request = `request-${id}`;
      expect(model.claim(id, token, 100 + index, 100)).toBe(true);
      expect(model.beginRequest(id, request, token, 101 + index)).toBe(true);
      expect(model.commitRequest(request, 102 + index)).toBe('committed');
      expect(model.acknowledge(id, request, token, 103 + index)).toBe(true);
    });
    const second = model.drainableOperationIds(10);
    expect(second).toEqual(Array.from({ length: 10 }, (_, index) => `op-${index + 11}`));
    second.forEach((id, index) => {
      const token = `token-${id}`;
      const request = `request-${id}`;
      expect(model.claim(id, token, 200 + index, 100)).toBe(true);
      expect(model.beginRequest(id, request, token, 201 + index)).toBe(true);
      expect(model.commitRequest(request, 202 + index)).toBe('committed');
      expect(model.acknowledge(id, request, token, 203 + index)).toBe(true);
    });
    expect(model.drainableOperationIds(10)).toEqual(
      Array.from({ length: 7 }, (_, index) => `op-${index + 21}`),
    );
    expect(() => model.assertInvariants()).not.toThrow();
  });

  it('keeps generated schedule traces deterministic and replayable by seed', () => {
    const generate = (seed: number, count: number) => {
      let state = seed >>> 0;
      const trace: Array<{ operationId: string; value: number; revision: number }> = [];
      for (let index = 0; index < count; index += 1) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        trace.push({
          operationId: `seed-${seed}-op-${index}`,
          value: state % 100000,
          revision: 1,
        });
      }
      return trace;
    };
    expect(generate(0x5eed, 100)).toEqual(generate(0x5eed, 100));
    expect(generate(0x5eed, 100)).not.toEqual(generate(0x5eee, 100));
  });
  it('executes a seeded mixed schedule and checks invariants after every transition', () => {
    const seed = 0x51a7e;
    let state = seed >>> 0;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    };
    const model = new OfflineSyncReferenceModel();
    model.setSession('account-a');
    const trace = Array.from({ length: 40 }, (_, index) => ({
      operationId: `generated-${index}`,
      value: next() % 100000,
      ambiguous: (next() & 1) === 1,
    }));
    let now = 100;
    for (const event of trace) {
      model.enqueue({
        operationId: event.operationId,
        entityKey: `generated-entity:${event.operationId}`,
        value: event.value,
        revision: 1,
      });
      const firstToken = `claim-a-${event.operationId}`;
      const firstRequest = `request-a-${event.operationId}`;
      expect(model.claim(event.operationId, firstToken, now, 10)).toBe(true);
      expect(model.beginRequest(event.operationId, firstRequest, firstToken, now + 1)).toBe(true);
      if (event.ambiguous) {
        expect(model.commitRequest(firstRequest, now + 2)).toBe('committed');
        now += 11;
        const retryToken = `claim-b-${event.operationId}`;
        const retryRequest = `request-b-${event.operationId}`;
        expect(model.claim(event.operationId, retryToken, now, 10)).toBe(true);
        expect(model.beginRequest(event.operationId, retryRequest, retryToken, now + 1)).toBe(true);
        expect(model.commitRequest(retryRequest, now + 2)).toBe('duplicate');
        expect(model.acknowledge(event.operationId, retryRequest, retryToken, now + 3)).toBe(true);
        expect(model.acknowledge(event.operationId, firstRequest, firstToken, now + 4)).toBe(false);
      } else {
        expect(model.commitRequest(firstRequest, now + 2)).toBe('committed');
        expect(model.acknowledge(event.operationId, firstRequest, firstToken, now + 3)).toBe(true);
        now += 1;
      }
      expect(model.getRemoteEffectCount(event.operationId)).toBe(1);
      expect(() => model.assertInvariants()).not.toThrow();
    }
    expect(trace).toHaveLength(40);
  });

});
