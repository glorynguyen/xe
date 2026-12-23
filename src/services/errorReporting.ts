import { addDoc, collection } from 'firebase/firestore';
import { auth, db } from './firebase';

const QUEUE_KEY = 'oil-reminder-error-reports-v1';
const LIMIT_QUEUE = 15;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_LIMIT = 5;
const DAY_LIMIT = 10;
const DAY_KEY = 'oil-reminder-error-report-day-v1';

export interface ErrorReportInput {
  source: string;
  error: unknown;
  componentStack?: string;
}

interface ErrorReport {
  source: string;
  name: string;
  message: string;
  stack: string;
  componentStack: string;
  appVersion: string;
  commit: string;
  buildTime: string;
  page: string;
  platform: string;
  language: string;
  online: boolean;
  capturedAt: string;
  fingerprint: string;
}

const seen = new Set<string>();
let sessionCount = 0;
let flushing = false;

function clean(value: unknown, max = 2500): string {
  return String(value ?? '')
    .replace(/([?&](?:token|access_token|id_token|api_key|key|password)=)[^&\\s]*/gi, '$1[REDACTED]')
    .replace(/Bearer\\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/gi, '[EMAIL]')
    .slice(0, max);
}

function fingerprint(source: string, name: string, message: string, stack: string): string {
  const input = [source, name, message, stack.split('\\n').slice(0, 3).join('\\n')].join('|');
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function readQueue(): ErrorReport[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - MAX_AGE_MS;
    return parsed.filter((item): item is ErrorReport =>
      Boolean(item && typeof item === 'object' &&
        typeof item.capturedAt === 'string' &&
        Date.parse(item.capturedAt) >= cutoff),
    ).slice(-LIMIT_QUEUE);
  } catch {
    return [];
  }
}

function writeQueue(queue: ErrorReport[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-LIMIT_QUEUE)));
  } catch {
    // Telemetry must never interfere with app usage when browser storage is unavailable.
  }
}

function withinDailyLimit(): boolean {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const stored = JSON.parse(localStorage.getItem(DAY_KEY) || '{}') as {
      day?: string;
      count?: number;
    };
    if (stored.day !== today) {
      localStorage.setItem(DAY_KEY, JSON.stringify({ day: today, count: 0 }));
      return true;
    }
    return (stored.count ?? 0) < DAY_LIMIT;
  } catch {
    return true;
  }
}

function incrementDailyCount(): void {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const stored = JSON.parse(localStorage.getItem(DAY_KEY) || '{}') as {
      day?: string;
      count?: number;
    };
    localStorage.setItem(
      DAY_KEY,
      JSON.stringify({ day: today, count: (stored.day === today ? stored.count ?? 0 : 0) + 1 }),
    );
  } catch {
    // Ignore storage failures.
  }
}

function createReport({ source, error, componentStack }: ErrorReportInput): ErrorReport {
  const err = error instanceof Error ? error : new Error(String(error ?? 'Unknown error'));
  const name = clean(err.name || 'Error', 100);
  const message = clean(err.message || 'Unknown error', 1000);
  const stack = clean(err.stack, 2500);
  return {
    source: clean(source, 80),
    name,
    message,
    stack,
    componentStack: clean(componentStack, 1200),
    appVersion: clean(__APP_VERSION__, 40),
    commit: clean(__APP_COMMIT__, 20),
    buildTime: clean(__APP_BUILD_TIME__, 40),
    // Deliberately exclude query strings, hashes, user IDs and vehicle data.
    page: clean(window.location.pathname, 120),
    platform: clean(navigator.platform, 80),
    language: clean(navigator.language, 20),
    online: navigator.onLine,
    capturedAt: new Date().toISOString(),
    fingerprint: fingerprint(source, name, message, stack),
  };
}

export function flushErrorReports(): void {
  if (flushing || !auth.currentUser || !navigator.onLine || !withinDailyLimit()) return;
  flushing = true;
  void (async () => {
    try {
      const queue = readQueue();
      while (queue.length > 0 && withinDailyLimit() && auth.currentUser && navigator.onLine) {
        const report = queue[0];
        await addDoc(collection(db, 'errorReports'), report);
        queue.shift();
        writeQueue(queue);
        incrementDailyCount();
      }
    } catch {
      // Keep unsent reports queued; never surface telemetry errors to the user.
    } finally {
      flushing = false;
    }
  })();
}

export function reportClientError(input: ErrorReportInput): void {
  try {
    if (sessionCount >= SESSION_LIMIT) return;
    const report = createReport(input);
    const dedupeKey = report.fingerprint;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    sessionCount += 1;

    const queue = readQueue();
    if (!queue.some((item) => item.fingerprint === report.fingerprint)) {
      queue.push(report);
      writeQueue(queue);
    }
    flushErrorReports();
  } catch {
    // Error reporting is best-effort and must not crash the application.
  }
}

export function installGlobalErrorReporting(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', (event) => {
    if (!event.error && !event.message) return;
    reportClientError({ source: 'window.error', error: event.error ?? event.message });
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError({ source: 'unhandledrejection', error: event.reason });
  });
  window.addEventListener('online', flushErrorReports);
}
