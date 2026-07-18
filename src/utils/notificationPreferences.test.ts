import { beforeEach, describe, expect, test } from 'vitest';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_PREFERENCES_STORAGE_KEY,
  loadNotificationPreferences,
  normalizeNotificationPreferences,
  saveNotificationPreferences,
} from './notificationPreferences';

describe('notification preference utilities', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  test('returns defaults when no preference exists', () => {
    expect(loadNotificationPreferences()).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
  });

  test('normalizes invalid and out-of-range values', () => {
    expect(
      normalizeNotificationPreferences({
        enabled: true,
        daysBeforeReminder: 900,
        kmBeforeReminder: -50,
      }),
    ).toEqual({
      enabled: true,
      daysBeforeReminder: 365,
      kmBeforeReminder: 0,
      documentExpiryReminderDays: 30,
    });

    expect(
      normalizeNotificationPreferences({
        daysBeforeReminder: Number.NaN,
        kmBeforeReminder: 'not a number' as unknown as number,
      }),
    ).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
  });

  test('saves and loads normalized preferences', () => {
    const saved = saveNotificationPreferences({
      enabled: true,
      daysBeforeReminder: 21.4,
      kmBeforeReminder: 750.2,
    });

    expect(saved).toEqual({
      enabled: true,
      daysBeforeReminder: 21,
      kmBeforeReminder: 750,
      documentExpiryReminderDays: 30,
    });
    expect(loadNotificationPreferences()).toEqual(saved);
  });

  test('ignores malformed localStorage payloads', () => {
    window.localStorage.setItem(NOTIFICATION_PREFERENCES_STORAGE_KEY, '{bad json');

    expect(loadNotificationPreferences()).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
  });
});
