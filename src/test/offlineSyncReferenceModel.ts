export type ReferenceOperationStatus = 'pending' | 'claimed' | 'acknowledged';

export interface ReferenceEntity<T = unknown> {
  uid: string;
  value: T;
  revision: number;
  deleted: boolean;
}

export interface ReferenceOperation {
  operationId: string;
  uid: string;
  entityKey: string;
  value: unknown;
  revision: number;
  deleted: boolean;
  dependencies: string[];
  sequence: number;
  status: ReferenceOperationStatus;
  claimToken?: string;
  leaseUntil?: number;
  sessionGeneration?: number;
  acknowledgedByToken?: string;
}

export interface RemoteReceipt {
  operationId: string;
  uid: string;
  entityKey: string;
  revision: number;
  deleted: boolean;
  payloadFingerprint: string;
  committedAt: number;
}

export interface InFlightRequest {
  requestId: string;
  operationId: string;
  uid: string;
  claimToken: string;
  sessionGeneration: number;
  startedAt: number;
}

export interface ReferenceSnapshot<T = unknown> {
  uid: string;
  entityKey: string;
  value: T;
  revision: number;
  deleted?: boolean;
  complete: boolean;
}

const stableValue = (value: unknown): string => {
  if (Array.isArray(value)) return '[' + value.map(stableValue).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value as Record<string, unknown>).sort()
      .map((key) => JSON.stringify(key) + ':' + stableValue((value as Record<string, unknown>)[key]))
      .join(',') + '}';
  }
  return JSON.stringify(value) ?? String(value);
};

/**
 * Independent expected-state oracle. It deliberately models the server commit
 * receipt separately from the browser's local acknowledgement. This distinction
 * makes "server committed, response lost" schedules representable.
 *
 * No production worker, provider, Dexie or Firebase implementation is imported.
 */
export class OfflineSyncReferenceModel {
  private activeUid: string | null = null;
  private sessionGeneration = 0;
  private nextSequence = 1;
  private readonly entities = new Map<string, ReferenceEntity>();
  private readonly operations = new Map<string, ReferenceOperation>();
  private readonly remoteReceipts = new Map<string, RemoteReceipt>();
  private readonly requests = new Map<string, InFlightRequest>();

  setSession(uid: string | null): void {
    this.activeUid = uid;
    this.sessionGeneration += 1;
  }

  getSessionGeneration(): number {
    return this.sessionGeneration;
  }

  getEntity<T = unknown>(entityKey: string): ReferenceEntity<T> | undefined {
    const entity = this.entities.get(entityKey);
    return entity ? { ...entity } as ReferenceEntity<T> : undefined;
  }

  getOperation(operationId: string): ReferenceOperation | undefined {
    const operation = this.operations.get(operationId);
    return operation ? { ...operation, dependencies: [...operation.dependencies] } : undefined;
  }

  getRemoteReceipt(operationId: string): RemoteReceipt | undefined {
    const receipt = this.remoteReceipts.get(operationId);
    return receipt ? { ...receipt } : undefined;
  }

  hasRemoteEffect(operationId: string): boolean {
    return this.remoteReceipts.has(operationId);
  }

  getRemoteEffectCount(operationId: string): number {
    return this.remoteReceipts.has(operationId) ? 1 : 0;
  }

  enqueue<T>(input: {
    operationId: string;
    entityKey: string;
    value: T;
    revision: number;
    deleted?: boolean;
    dependencies?: string[];
  }): void {
    if (!this.activeUid) throw new Error('Cannot enqueue without an authenticated owner');
    if (!input.operationId.trim() || !input.entityKey.trim()) throw new Error('Operation and entity keys are required');
    if (!Number.isInteger(input.revision) || input.revision < 1) throw new Error('Revision must be a positive integer');
    if (this.operations.has(input.operationId)) throw new Error('Operation ID must be unique');

    const current = this.entities.get(input.entityKey);
    if (current && current.uid !== this.activeUid) throw new Error('Entity key is owned by another account');
    if (current && input.revision <= current.revision) throw new Error('Local revisions must increase monotonically');

    const dependencies = [...new Set(input.dependencies ?? [])];
    for (const dependencyId of dependencies) {
      const dependency = this.operations.get(dependencyId);
      if (!dependency || dependency.uid !== this.activeUid) {
        throw new Error('Dependency must exist and belong to the active owner');
      }
      if (dependencyId === input.operationId) throw new Error('Operation cannot depend on itself');
    }

    const operation: ReferenceOperation = {
      operationId: input.operationId,
      uid: this.activeUid,
      entityKey: input.entityKey,
      value: input.value,
      revision: input.revision,
      deleted: input.deleted ?? false,
      dependencies,
      sequence: this.nextSequence++,
      status: 'pending',
    };
    this.entities.set(input.entityKey, {
      uid: this.activeUid,
      value: input.value,
      revision: input.revision,
      deleted: input.deleted ?? false,
    });
    this.operations.set(input.operationId, operation);
  }

  claim(operationId: string, claimToken: string, now: number, leaseMs: number): boolean {
    const operation = this.operations.get(operationId);
    if (!operation || !this.activeUid || operation.uid !== this.activeUid) return false;
    if (!claimToken.trim() || !Number.isFinite(now) || !Number.isFinite(leaseMs) || leaseMs <= 0) return false;
    if (operation.status === 'acknowledged') return false;
    if (operation.status === 'claimed' && (operation.leaseUntil ?? 0) > now) return false;
    if (!operation.dependencies.every((id) => this.operations.get(id)?.status === 'acknowledged')) return false;

    operation.status = 'claimed';
    operation.claimToken = claimToken;
    operation.leaseUntil = now + leaseMs;
    operation.sessionGeneration = this.sessionGeneration;
    return true;
  }

  /** Capture the authorization/session at request start; a network request may outlive its lease. */
  beginRequest(operationId: string, requestId: string, claimToken: string, now: number): boolean {
    const operation = this.operations.get(operationId);
    if (!operation || !this.activeUid || operation.uid !== this.activeUid) return false;
    if (!requestId.trim() || this.requests.has(requestId)) return false;
    if (
      operation.status !== 'claimed' ||
      operation.claimToken !== claimToken ||
      (operation.leaseUntil ?? 0) <= now ||
      operation.sessionGeneration !== this.sessionGeneration ||
      !operation.dependencies.every((id) => this.operations.get(id)?.status === 'acknowledged')
    ) return false;

    this.requests.set(requestId, {
      requestId,
      operationId,
      uid: operation.uid,
      claimToken,
      sessionGeneration: this.sessionGeneration,
      startedAt: now,
    });
    return true;
  }

  /**
   * Models the remote transaction/receipt. It can finish after lease expiry or
   * logout because the request was already in flight. Replays with the same
   * operation ID return the existing receipt; a different payload is rejected.
   */
  commitRequest(requestId: string, now: number): 'committed' | 'duplicate' | 'rejected' {
    const request = this.requests.get(requestId);
    if (!request) return 'rejected';
    const operation = this.operations.get(request.operationId);
    if (!operation || operation.uid !== request.uid) return 'rejected';
    if (!operation.dependencies.every((id) => this.remoteReceipts.has(id))) return 'rejected';

    const fingerprint = stableValue({
      uid: operation.uid,
      entityKey: operation.entityKey,
      value: operation.value,
      revision: operation.revision,
      deleted: operation.deleted,
    });
    const existing = this.remoteReceipts.get(operation.operationId);
    if (existing) return existing.payloadFingerprint === fingerprint ? 'duplicate' : 'rejected';

    this.remoteReceipts.set(operation.operationId, {
      operationId: operation.operationId,
      uid: operation.uid,
      entityKey: operation.entityKey,
      revision: operation.revision,
      deleted: operation.deleted,
      payloadFingerprint: fingerprint,
      committedAt: now,
    });
    return 'committed';
  }

  /** Local ack is a separate, session- and lease-fenced transition. */
  acknowledge(operationId: string, requestId: string, claimToken: string, now: number): boolean {
    const operation = this.operations.get(operationId);
    const request = this.requests.get(requestId);
    if (!operation || !request || request.operationId !== operationId) return false;

    if (operation.status === 'acknowledged') {
      return operation.acknowledgedByToken === claimToken &&
        request.claimToken === claimToken &&
        request.sessionGeneration === this.sessionGeneration;
    }
    if (
      !this.activeUid ||
      operation.uid !== this.activeUid ||
      request.uid !== this.activeUid ||
      operation.status !== 'claimed' ||
      operation.claimToken !== claimToken ||
      request.claimToken !== claimToken ||
      (operation.leaseUntil ?? 0) <= now ||
      operation.sessionGeneration !== this.sessionGeneration ||
      request.sessionGeneration !== this.sessionGeneration ||
      !this.remoteReceipts.has(operationId)
    ) return false;

    operation.status = 'acknowledged';
    operation.acknowledgedByToken = claimToken;
    return true;
  }

  applySnapshot<T>(input: ReferenceSnapshot<T>): boolean {
    if (!input.complete || input.uid !== this.activeUid) return false;
    const pendingIntent = [...this.operations.values()].some((operation) =>
      operation.uid === input.uid &&
      operation.entityKey === input.entityKey &&
      operation.status !== 'acknowledged',
    );
    if (pendingIntent) return false;

    const current = this.entities.get(input.entityKey);
    if (current && current.uid !== input.uid) return false;
    if (current && input.revision <= current.revision) return false;

    this.entities.set(input.entityKey, {
      uid: input.uid,
      value: input.value,
      revision: input.revision,
      deleted: input.deleted ?? false,
    });
    return true;
  }

  drainableOperationIds(limit: number): string[] {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Batch limit must be a positive integer');
    if (!this.activeUid) return [];
    return [...this.operations.values()]
      .filter((operation) =>
        operation.uid === this.activeUid &&
        operation.status === 'pending' &&
        operation.dependencies.every((id) => this.operations.get(id)?.status === 'acknowledged'),
      )
      .sort((a, b) => a.sequence - b.sequence)
      .slice(0, limit)
      .map((operation) => operation.operationId);
  }

  assertInvariants(): void {
    const sequences = new Set<number>();
    for (const operation of this.operations.values()) {
      if (sequences.has(operation.sequence)) throw new Error('Duplicate outbox sequence');
      sequences.add(operation.sequence);
      for (const dependencyId of operation.dependencies) {
        const dependency = this.operations.get(dependencyId);
        if (!dependency || dependency.uid !== operation.uid) {
          throw new Error(`Cross-account or missing dependency: ${operation.operationId}`);
        }
        if (operation.status === 'acknowledged' && dependency.status !== 'acknowledged') {
          throw new Error(`Acknowledged operation has unresolved dependency: ${operation.operationId}`);
        }
      }
      const receipt = this.remoteReceipts.get(operation.operationId);
      if (receipt && (receipt.uid !== operation.uid || receipt.entityKey !== operation.entityKey ||
        receipt.revision !== operation.revision)) {
        throw new Error(`Remote receipt identity mismatch: ${operation.operationId}`);
      }
      if (operation.status === 'acknowledged' && !receipt) {
        throw new Error(`Acknowledged operation has no remote receipt: ${operation.operationId}`);
      }
    }
  }
}
