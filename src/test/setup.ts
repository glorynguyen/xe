import '@testing-library/jest-dom';
import { beforeEach, vi } from 'vitest';

const dexieInstances = vi.hoisted(() => [] as Array<{ __reset: () => void }>);


const createMemoryStorage = (): Storage => {
  let values: Record<string, string> = {};

  return {
    get length() {
      return Object.keys(values).length;
    },
    clear: () => {
      values = {};
    },
    getItem: (key: string) => values[key] ?? null,
    key: (index: number) => Object.keys(values)[index] ?? null,
    removeItem: (key: string) => {
      delete values[key];
    },
    setItem: (key: string, value: string) => {
      values[key] = String(value);
    },
  };
};

const testLocalStorage = createMemoryStorage();

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: testLocalStorage,
});

if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: testLocalStorage,
  });
}

beforeEach(() => {
  testLocalStorage.clear();
  dexieInstances.forEach((instance) => instance.__reset());
});

// Web Locks are available in supported browsers; provide a deterministic test shim.
if (typeof navigator !== 'undefined') {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: async (_name: string, _options: { mode: 'shared' | 'exclusive' }, callback: () => Promise<unknown>) =>
        callback(),
    },
  });
}

// Mock Firebase
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: function () {
    return {};
  },
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  initializeFirestore: vi.fn(() => ({})),
  persistentLocalCache: vi.fn(),
  persistentMultipleTabManager: vi.fn(),
  connectFirestoreEmulator: vi.fn(),
  collection: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  doc: vi.fn(),
  setDoc: vi.fn(),
  writeBatch: vi.fn(),
  addDoc: vi.fn(),
  Timestamp: {
    now: vi.fn(() => ({ seconds: 0, nanoseconds: 0 })),
  },
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
  connectStorageEmulator: vi.fn(),
}));

vi.mock('firebase/messaging', () => ({
  getMessaging: vi.fn(() => ({})),
  getToken: vi.fn(),
  onMessage: vi.fn(),
  isSupported: vi.fn(() => Promise.resolve(false)),
}));

// Mock Dexie with isolated in-memory tables. Keep table/query behavior realistic enough
// for identity-boundary and provider unit tests; integration tests use real browser IndexedDB.
vi.mock('dexie', () => {
  type Row = Record<string, any>;
  class MemoryQuery {
    private predicate: (row: Row) => boolean = () => true;
    private sorter: ((a: Row, b: Row) => number) | null = null;
    constructor(private readonly rows: () => Row[], private readonly index = '') {}
    equals(value: unknown) {
      const keys = this.index.replace(/^\[|\]$/g, '').split('+');
      this.predicate = (row) => {
        const actual = keys.map((key) => row[key]);
        return Array.isArray(value)
          ? actual.every((item, i) => item === value[i])
          : actual[0] === value;
      };
      return this;
    }
    between(lower: unknown, upper: unknown) {
      this.predicate = (row) => {
        const keys = this.index.replace(/^\[|\]$/g, '').split('+');
        const actual = keys.map((key) => row[key]);
        const compare = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));
        return compare(actual, lower) >= 0 && compare(actual, upper) <= 0;
      };
      return this;
    }
    filter(predicate: (row: Row) => boolean) {
      const previous = this.predicate;
      this.predicate = (row) => previous(row) && predicate(row);
      return this;
    }
    and(predicate: (row: Row) => boolean) { return this.filter(predicate); }
    reverse() {
      const previous = this.sorter;
      this.sorter = (a, b) => previous ? previous(b, a) : -1;
      return this;
    }
    private values() {
      const values = this.rows().filter(this.predicate);
      return this.sorter ? values.sort(this.sorter) : values;
    }
    async first() { return this.values()[0]; }
    async toArray() { return this.values().slice(); }
    async count() { return this.values().length; }
    async delete() {
      const selected = new Set(this.values());
      const rows = this.rows();
      for (let i = rows.length - 1; i >= 0; i--) if (selected.has(rows[i])) rows.splice(i, 1);
    }
    async modify(changes: ((row: Row) => void) | Row) {
      this.values().forEach((row) => typeof changes === 'function' ? changes(row) : Object.assign(row, changes));
    }
    async sortBy(key: string) {
      return this.values().sort((a, b) => String(a[key]).localeCompare(String(b[key])));
    }
  }
  class MemoryTable {
    private rows: Row[] = [];
    private nextKey = 1;
    private readonly primaryKey: string;
    constructor(name: string) {
      // Mirror the real Dexie schema: syncOutbox uses ++sequence, while the
      // other auto-increment and string-keyed tables use their declared id key.
      this.primaryKey = name === 'syncOutbox' ? 'sequence' : 'id';
    }
    __reset() { this.rows = []; this.nextKey = 1; }
    __snapshot() {
      return { rows: this.rows.map((row) => ({ ...row })), nextKey: this.nextKey };
    }
    __restore(snapshot: { rows: Row[]; nextKey: number }) {
      this.rows = snapshot.rows.map((row) => ({ ...row }));
      this.nextKey = snapshot.nextKey;
    }
    async add(value: Row, key?: string | number) {
      const row = { ...value };
      if (key !== undefined) row[this.primaryKey] = key;
      if (row[this.primaryKey] === undefined) row[this.primaryKey] = this.nextKey++;
      this.rows.push(row);
      return row[this.primaryKey];
    }
    async put(value: Row, key?: string | number) {
      const row = { ...value };
      if (key !== undefined) row[this.primaryKey] = key;
      const index = this.rows.findIndex((item) => item[this.primaryKey] === row[this.primaryKey]);
      if (index >= 0) this.rows[index] = row; else this.rows.push(row);
      return row[this.primaryKey];
    }
    async get(key: string | number) { return this.rows.find((row) => row[this.primaryKey] === key); }
    async update(key: string | number, changes: Row) {
      const row = this.rows.find((item) => item[this.primaryKey] === key);
      if (!row) return 0;
      Object.assign(row, changes);
      return 1;
    }
    async delete(key: string | number) {
      this.rows = this.rows.filter((row) => row[this.primaryKey] !== key);
    }
    async clear() { this.rows = []; this.nextKey = 1; }
    async toArray() { return this.rows.slice(); }
    where(index: string) { return new MemoryQuery(() => this.rows, index); }
    orderBy(index: string) {
      const query = new MemoryQuery(() => this.rows, index);
      (query as any).sorter = (a: Row, b: Row) => {
        const left = a[index], right = b[index];
        return left < right ? -1 : left > right ? 1 : 0;
      };
      return query;
    }
    toCollection() { return new MemoryQuery(() => this.rows); }
  }
  class MockDexie {
    static minKey = -Infinity;
    static maxKey = [[]];
    private tables = new Map<string, MemoryTable>();
    constructor(_name?: string) { dexieInstances.push(this as any); }
    version() {
      const version = { stores: () => version, upgrade: () => version };
      return version;
    }
    table(name: string) {
      if (!this.tables.has(name)) this.tables.set(name, new MemoryTable(name));
      return this.tables.get(name)!;
    }
    async transaction(...args: any[]) {
      const callback = args[args.length - 1] as (transaction: {
        table: (name: string) => MemoryTable;
        abort: () => void;
      }) => unknown;
      const scopedTables = Array.isArray(args[1]) ? args[1] as MemoryTable[] : [];
      const snapshots = scopedTables.map((table) => [table, table.__snapshot()] as const);
      let aborted = false;
      const transaction = {
        table: (name: string) => this.table(name),
        abort: () => { aborted = true; },
      };
      const rollback = () => {
        snapshots.forEach(([table, snapshot]) => table.__restore(snapshot));
      };

      try {
        const result = await callback(transaction);
        if (aborted) {
          rollback();
          throw new DOMException('Transaction aborted', 'AbortError');
        }
        return result;
      } catch (error) {
        rollback();
        throw error;
      }
    }
    __reset() { this.tables.forEach((table) => table.__reset()); }
  }
  const liveQuery = (producer: () => unknown) => ({
    subscribe(observer: { next?: (value: unknown) => void; error?: (error: unknown) => void }) {
      Promise.resolve().then(producer).then((value) => observer.next?.(value)).catch((error) => observer.error?.(error));
      return { unsubscribe: vi.fn() };
    },
  });
  return { default: MockDexie, liveQuery };
});

