import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { isSnoozed, loadSnoozes, saveSnoozes, snoozeUntil, SNOOZES_STORAGE_KEY } from './snoozes';

describe('snoozes', () => {
  const now = new Date('2026-10-17T12:00:00Z');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('round-trips snoozes through localStorage', () => {
    const until = snoozeUntil(7, now).toISOString();
    saveSnoozes({ 'maintenance:v1:oil': until });

    expect(loadSnoozes(now)).toEqual({ 'maintenance:v1:oil': until });
  });

  test('drops expired and malformed entries on load', () => {
    localStorage.setItem(
      SNOOZES_STORAGE_KEY,
      JSON.stringify({
        active: '2026-10-20T00:00:00Z',
        expired: '2026-10-01T00:00:00Z',
        garbage: 'not-a-date',
        wrongType: 42,
      }),
    );

    expect(loadSnoozes(now)).toEqual({ active: '2026-10-20T00:00:00Z' });
  });

  test('returns an empty map for invalid JSON or non-object values', () => {
    localStorage.setItem(SNOOZES_STORAGE_KEY, '{oops');
    expect(loadSnoozes(now)).toEqual({});

    localStorage.setItem(SNOOZES_STORAGE_KEY, JSON.stringify(['a']));
    expect(loadSnoozes(now)).toEqual({});
  });

  test('isSnoozed respects the expiry time', () => {
    const snoozes = { a: '2026-10-18T00:00:00Z', b: '2026-10-16T00:00:00Z' };
    expect(isSnoozed(snoozes, 'a', now)).toBe(true);
    expect(isSnoozed(snoozes, 'b', now)).toBe(false);
    expect(isSnoozed(snoozes, 'missing', now)).toBe(false);
  });

  test('snoozeUntil adds whole days', () => {
    expect(snoozeUntil(30, now).toISOString()).toBe('2026-11-16T12:00:00.000Z');
  });
});
