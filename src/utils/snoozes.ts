export const SNOOZES_STORAGE_KEY = 'xe.snoozes';

export type SnoozeMap = Record<string, string>;

export function loadSnoozes(now = new Date()): SnoozeMap {
  if (typeof window === 'undefined') return {};

  try {
    const raw = window.localStorage.getItem(SNOOZES_STORAGE_KEY);
    if (!raw) return {};

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    // Drop malformed and expired entries so storage does not grow forever.
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([, until]) =>
          typeof until === 'string' &&
          Number.isFinite(Date.parse(until)) &&
          Date.parse(until) > now.getTime(),
      ),
    ) as SnoozeMap;
  } catch {
    return {};
  }
}

export function saveSnoozes(snoozes: SnoozeMap) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(SNOOZES_STORAGE_KEY, JSON.stringify(snoozes));
}

export function isSnoozed(snoozes: SnoozeMap, key: string, now = new Date()): boolean {
  const until = snoozes[key];
  return Boolean(until) && Date.parse(until) > now.getTime();
}

export function snoozeUntil(days: number, now = new Date()): Date {
  const until = new Date(now);
  until.setDate(until.getDate() + days);
  return until;
}
