import { NotificationSettings } from '../types';

export const NOTIFICATION_PREFERENCES_STORAGE_KEY = 'xe.notificationPreferences';

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationSettings = {
  enabled: false,
  daysBeforeReminder: 14,
  kmBeforeReminder: 500,
  documentExpiryReminderDays: 30,
};

const clampInteger = (value: unknown, min: number, max: number, fallback: number): number => {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;

  return Math.min(max, Math.max(min, Math.round(parsed)));
};

export function normalizeNotificationPreferences(
  preferences: Partial<NotificationSettings> | null | undefined,
): NotificationSettings {
  return {
    enabled: Boolean(preferences?.enabled),
    daysBeforeReminder: clampInteger(
      preferences?.daysBeforeReminder,
      0,
      365,
      DEFAULT_NOTIFICATION_PREFERENCES.daysBeforeReminder,
    ),
    kmBeforeReminder: clampInteger(
      preferences?.kmBeforeReminder,
      0,
      10000,
      DEFAULT_NOTIFICATION_PREFERENCES.kmBeforeReminder,
    ),
    documentExpiryReminderDays: clampInteger(
      preferences?.documentExpiryReminderDays,
      0,
      365,
      DEFAULT_NOTIFICATION_PREFERENCES.documentExpiryReminderDays ?? 30,
    ),
  };
}

export function loadNotificationPreferences(): NotificationSettings {
  if (typeof window === 'undefined') {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }

  try {
    const rawPreferences = window.localStorage.getItem(NOTIFICATION_PREFERENCES_STORAGE_KEY);
    if (!rawPreferences) return DEFAULT_NOTIFICATION_PREFERENCES;

    return normalizeNotificationPreferences(JSON.parse(rawPreferences));
  } catch {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}

export function saveNotificationPreferences(
  preferences: Partial<NotificationSettings>,
): NotificationSettings {
  const normalizedPreferences = normalizeNotificationPreferences(preferences);

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(
      NOTIFICATION_PREFERENCES_STORAGE_KEY,
      JSON.stringify(normalizedPreferences),
    );
  }

  return normalizedPreferences;
}
