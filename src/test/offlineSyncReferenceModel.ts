export type ReferenceOperationStatus = 'pending' | 'claimed' | 'acknowledged';

export interface ReferenceOperation {
  operationId: string;
  uid: string;
  entityKey: string;
  dependencies: string[];
  status: ReferenceOperationStatus;
  claimToken?: string;
  leaseUntil?: number;
  sessionGeneration?: number;
}

export interface ReferenceEntity<T = unknown> {
  uid: string;
  value: T;
  revision: number;
  deleted: boolean;
}

/**
 * Deliberately small, independent oracle for generated sync schedules.
 *
 * This model does not call production providers, workers, Dexie or Firebase.
 * Tests drive it with the same abstract events as the system under test, then
 * compare the real persisted/cloud state to this expected state.
 */
export class OfflineSyncReferenceModel {
  private activeUid: string | null = null;
  private sessionGeneration = 0;
  private readonly entities = new Map<string, ReferenceEntity>();
  private readonly operations = new Map<string, ReferenceOperation>();
  private readonly remoteEffects = new Set<string>();

  setSession(uid: string | null): void {
    this.activeUid = uid;
    this.sessionGeneration += 1;
  }

  getEntity<T = unknown>(entityKey: string): ReferenceEntity<T> | undefined {
    return this.entities.get(entityKey) as ReferenceEntity<T> | undefined;
  }

  getOperation(operationId: string): ReferenceOperation | undefined {
    const operation = this.operations.get(operationId);
    return operation ? { ...operation, dependencies: [...operation.dependencies] } : undefined;
  }

  hasRemoteEffect(operationId: string): boolean {
    return this.remoteEffects.has(operationId);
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
    if (this.operations.has(input.operationId)) throw new Error('Operation ID must be unique');
    const dependencies = input.dependencies ?? [];
    for (const dependencyId of dependencies) {
      const dependency = this.operations.get(dependencyId);
      if (!dependency || dependency.uid !== this.activeUid) {
        throw new Error('Dependency must exist and belong to the active owner');
      }
    }

    this.entities.set(input.entityKey, {
      uid: this.activeUid,
      value: input.value,
      revision: input.revision,
      deleted: input.deleted ?? false,
    });
    this.operations.set(input.operationId, {
      operationId: input.operationId,
      uid: this.activeUid,
      entityKey: input.entityKey,
      dependencies: [...dependencies],
      status: 'pending',
    });
  }

  claim(operationId: string, claimToken: string, now: number, leaseMs: number): boolean {
    const operation = this.operations.get(operationId);
    if (!operation || !this.activeUid || operation.uid !== this.activeUid) return false;
    if (operation.status === 'acknowledged') return false;
    if (operation.status === 'claimed' && (operation.leaseUntil ?? 0) > now) return false;
    if (!operation.dependencies.every((id) => this.operations.get(id)?.status === 'acknowledged')) {
      return false;
    }

    operation.status = 'claimed';
    operation.claimToken = claimToken;
    operation.leaseUntil = now + leaseMs;
    operation.sessionGeneration = this.sessionGeneration;
    return true;
  }

  acknowledge(operationId: string, claimToken: string, now: number): boolean {
    const operation = this.operations.get(operationId);
    if (!operation || operation.status === 'acknowledged') {
      return Boolean(operation && this.remoteEffects.has(operationId));
    }
    if (
      !this.activeUid ||
      operation.uid !== this.activeUid ||
      operation.status !== 'claimed' ||
      operation.claimToken !== claimToken ||
      (operation.leaseUntil ?? 0) <= now ||
      operation.sessionGeneration !== this.sessionGeneration ||
      !operation.dependencies.every((id) => this.operations.get(id)?.status === 'acknowledged')
    ) {
      return false;
    }

    // Set semantics model one logical remote effect per durable operation ID.
    this.remoteEffects.add(operationId);
    operation.status = 'acknowledged';
    return true;
  }

  applySnapshot<T>(input: {
    uid: string;
    entityKey: string;
    value: T;
    revision: number;
    deleted?: boolean;
    complete: boolean;
  }): boolean {
    if (!input.complete || input.uid !== this.activeUid) return false;
    const pendingIntent = [...this.operations.values()].some(
      (operation) => operation.uid === input.uid &&
        operation.entityKey === input.entityKey &&
        operation.status !== 'acknowledged',
    );
    if (pendingIntent) return false;

    const current = this.entities.get(input.entityKey);
    if (current && current.uid !== input.uid) return false;
    if (current && input.revision < current.revision) return false;
    if (current?.deleted && input.deleted === false && input.revision <= current.revision) {
      return false;
    }

    this.entities.set(input.entityKey, {
      uid: input.uid,
      value: input.value,
      revision: input.revision,
      deleted: input.deleted ?? false,
    });
    return true;
  }

  assertInvariants(): void {
    for (const operation of this.operations.values()) {
      for (const dependencyId of operation.dependencies) {
        const dependency = this.operations.get(dependencyId);
        if (!dependency || dependency.uid !== operation.uid) {
          throw new Error(`Cross-account or missing dependency: ${operation.operationId}`);
        }
        if (operation.status === 'acknowledged' && dependency.status !== 'acknowledged') {
          throw new Error(`Acknowledged operation has unresolved dependency: ${operation.operationId}`);
        }
      }
      if (operation.status === 'acknowledged' && !this.remoteEffects.has(operation.operationId)) {
        throw new Error(`Acknowledged operation has no remote effect: ${operation.operationId}`);
      }
    }
  }
}
