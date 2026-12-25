import { useState, useEffect } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../services/firebase';
import { useAuth } from '../contexts/AuthContext';
import { requestNotificationPermission } from '../services/firebase';
import { Page } from '../types';
import {
  loadNotificationPreferences,
  saveNotificationPreferences,
} from '../utils/notificationPreferences';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { useLanguage } from '../contexts/LanguageProvider';
import { Alert, Button, Checkbox, FormField } from '../components/ui';
import './NotificationSettings.css';

interface NotificationSettingsProps {
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

export default function NotificationSettings({ onNavigate }: NotificationSettingsProps) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [savingTiming, setSavingTiming] = useState(false);
  const [testingNotification, setTestingNotification] = useState(false);
  const { distanceLabel, toStorage, toDisplay } = useFormatDistance();
  const { t } = useLanguage();
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [reminderPreferences, setReminderPreferences] = useState(loadNotificationPreferences);
  const [permissionStatus, setPermissionStatus] = useState<NotificationPermission>(() => {
    if ('Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    if ('Notification' in window) {
      return Notification.permission === 'granted';
    }
    return false;
  });

  useEffect(() => {
    // Permission might change externally (though rare without refresh)
    // but we've initialized it above.
    // This effect is now mostly empty but could be used to sync if needed.
  }, []);

  const handleToggleNotifications = async () => {
    if (!user) {
      setError(t('signInToEnableNotifications'));
      return;
    }

    setLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      if (notificationsEnabled) {
        // User wants to disable notifications
        setNotificationsEnabled(false);
        setReminderPreferences(
          saveNotificationPreferences({
            ...reminderPreferences,
            enabled: false,
          }),
        );

        // Update user document to remove FCM token
        await updateDoc(doc(db, 'users', user.uid), {
          fcmToken: null,
          notificationsEnabled: false,
        });

        setSuccessMessage(t('notificationsDisabledSuccess'));
      } else {
        // User wants to enable notifications
        // Request permission and get FCM token
        const token = await requestNotificationPermission();

        if (token) {
          // Permission granted, save token
          await updateDoc(doc(db, 'users', user.uid), {
            fcmToken: token,
            notificationsEnabled: true,
          });

          setNotificationsEnabled(true);
          setReminderPreferences(
            saveNotificationPreferences({
              ...reminderPreferences,
              enabled: true,
            }),
          );
          setPermissionStatus('granted');
          setSuccessMessage(t('notificationsEnabledSuccess'));
        } else {
          // Permission denied or not available
          setError(t('enableNotificationsFailed'));
          setPermissionStatus(Notification.permission);
        }
      }
    } catch (err) {
      console.error('Error toggling notifications:', err);
      setError(t('updateNotificationSettingsFailed'));
    } finally {
      setLoading(false);
    }
  };

  const handleReminderTimingChange = (
    field: 'daysBeforeReminder' | 'kmBeforeReminder' | 'documentExpiryReminderDays',
    value: string,
  ) => {
    const parsed = Number(value);
    setReminderPreferences((prev) => ({
      ...prev,
      [field]: Number.isFinite(parsed) ? parsed : 0,
    }));
  };

  const handleSaveReminderTiming = async () => {
    setSavingTiming(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const savedPreferences = saveNotificationPreferences({
        ...reminderPreferences,
        enabled: notificationsEnabled,
      });
      setReminderPreferences(savedPreferences);

      if (user) {
        await updateDoc(doc(db, 'users', user.uid), {
          daysBeforeReminder: savedPreferences.daysBeforeReminder,
          kmBeforeReminder: savedPreferences.kmBeforeReminder,
          documentExpiryReminderDays: savedPreferences.documentExpiryReminderDays,
          notificationPreferences: savedPreferences,
        });
      }

      setSuccessMessage(t('reminderTimingSaved'));
    } catch (err) {
      console.error('Error saving reminder timing:', err);
      setError(t('saveReminderTimingFailed'));
    } finally {
      setSavingTiming(false);
    }
  };

  const handleTestNotification = async () => {
    if (!('Notification' in window)) {
      setError(t('notificationsUnsupported'));
      return;
    }

    if (Notification.permission !== 'granted') {
      setError(t('notificationPermissionMissing'));
      return;
    }

    setTestingNotification(true);
    setError(null);
    setSuccessMessage(null);

    try {
      // Create a test notification
      const notification = new Notification('🛢️ OilReminder Test', {
        body: t('testNotificationBody'),
        icon: '/icons/manifest-icon-192.maskable.png',
        badge: '/icons/manifest-icon-192.maskable.png',
        tag: 'test-notification',
        requireInteraction: false,
        data: {
          type: 'test',
          timestamp: Date.now(),
        },
      });

      // Handle notification click
      notification.onclick = () => {
        window.focus();
        notification.close();
      };

      // Auto-close after 6 seconds
      setTimeout(() => {
        notification.close();
      }, 6000);

      // Show success message after a short delay
      setTimeout(() => {
        setSuccessMessage(t('testNotificationSent'));
        setTestingNotification(false);
      }, 500);
    } catch (err) {
      console.error('Error sending test notification:', err);
      setError(t('sendTestNotificationFailed'));
      setTestingNotification(false);
    }
  };

  const handleOpenSystemSettings = () => {
    if (permissionStatus === 'denied') {
      alert(
        t('notificationsBlockedAlert'),
      );
    }
  };

  return (
    <div className="form-page">
      <header className="form-header">
        <Button variant="ghost" className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← {t('back')}
        </Button>
        <h1>{t('notificationSettings')}</h1>
      </header>

      <div className="form-container">
        <div className="settings-info">
          <h3>🔔 {t('pushNotifications')}</h3>
          <p>
            {t('notificationIntro')}
          </p>
        </div>

        <div className="notification-toggle-container">
          <div className="toggle-row">
            <div className="toggle-info">
              <strong id="notification-toggle-label">{t('enablePushNotifications')}</strong>
              <p id="notification-toggle-description" className="toggle-description">
                {t('receiveAlerts')} {notificationsEnabled ? `✓ ${t('enabled')}` : `✗ ${t('disabled')}`}
              </p>
            </div>
            <label className="toggle-switch">
              <Checkbox
                checked={notificationsEnabled}
                onChange={handleToggleNotifications}
                aria-labelledby="notification-toggle-label"
                aria-describedby="notification-toggle-description"
                disabled={loading || permissionStatus === 'denied'}
              />
              <span className="toggle-slider"></span>
            </label>
          </div>

          {permissionStatus === 'denied' && (
            <Alert
              variant="warning"
              className="alert"
              style={{ marginTop: '1rem' }}
            >
              <strong>⚠️ {t('notificationsBlocked')}</strong>
              <p>{t('blockedInstructions')}</p>
              <Button
                variant="secondary"
                size="sm"
                className="btn-secondary btn-small"
                onClick={handleOpenSystemSettings}
                className="notification-active-hint"
              >
                {t('viewInstructions')}
              </Button>
            </Alert>
          )}

          {error && (
            <Alert
              variant="error"
              className="alert"
              style={{ marginTop: '1rem' }}
            >
              {error}
            </Alert>
          )}

          {successMessage && (
            <Alert
              variant="success"
              className="alert"
              style={{ marginTop: '1rem' }}
            >
              {successMessage}
            </Alert>
          )}
        </div>

        <div className="reminder-timing-section">
          <div className="settings-info">
            <h3>⏱️ {t('reminderTiming')}</h3>
            <p>
              {t('reminderTimingHint')}
            </p>
          </div>

          <div className="form-grid">
            <FormField
              id="days-before-reminder"
              label={t('daysBeforeDue')}
              className="form-group notification-form-field"
            >
              <input
                type="number"
                min="0"
                max="365"
                value={reminderPreferences.daysBeforeReminder}
                onChange={(event) =>
                  handleReminderTimingChange('daysBeforeReminder', event.target.value)
                }
              />
            </FormField>

            <FormField
              id="km-before-reminder"
              label={distanceLabel === 'km' ? t('kilometersBeforeDue') : t('milesBeforeDue')}
              className="form-group notification-form-field"
            >
              <input
                type="number"
                min="0"
                max="10000"
                step="50"
                value={Math.round(toDisplay(reminderPreferences.kmBeforeReminder))}
                onChange={(event) => {
                  const displayValue = Number(event.target.value);
                  const kmValue = Number.isFinite(displayValue) ? toStorage(displayValue) : 0;
                  setReminderPreferences((prev) => ({ ...prev, kmBeforeReminder: kmValue }));
                }}
              />
            </FormField>

            <FormField
              id="document-expiry-reminder"
              label={t('daysBeforeDocumentExpiry')}
              className="form-group notification-form-field"
            >
              <input
                type="number"
                min="0"
                max="365"
                value={reminderPreferences.documentExpiryReminderDays ?? 30}
                onChange={(event) =>
                  handleReminderTimingChange('documentExpiryReminderDays', event.target.value)
                }
              />
            </FormField>
          </div>

          <Button
            className="btn-primary"
            onClick={handleSaveReminderTiming}
            loading={savingTiming}
            className="notification-full-width"
          >
            {savingTiming ? t('saving') : t('saveReminderTiming')}
          </Button>
        </div>

        <div className="settings-info notification-platform-info">
          <h3>📱 {t('platformNotes')}</h3>
          <ul className="notification-platform-list">
            <li>
              <strong>{t('iosSafari')}</strong> {t('iosNotificationHint')}
            </li>
            <li>
              <strong>{t('androidChrome')}</strong> {t('androidNotificationHint')}
            </li>
            <li>
              <strong>{t('desktop')}</strong> {t('desktopNotificationHint')}
            </li>
          </ul>
        </div>

        {notificationsEnabled && (
          <>
            <div className="test-notification-section" className="test-notification-section">
              <div className="test-card">
                <div className="test-card-header">
                  <span className="test-icon">🧪</span>
                  <h3>{t('testNotifications')}</h3>
                </div>
                <p>
                  {t('testNotificationHint')}
                </p>
                <Button
                  className="btn-primary"
                  onClick={handleTestNotification}
                  loading={testingNotification}
                  className="notification-full-width notification-test-action"
                >
                  {testingNotification ? (
                    <>
                      <span className="spinner-small"></span>
                      {t('sending')}
                    </>
                  ) : (
                    <>🔔 {t('sendTestNotification')}</>
                  )}
                </Button>
                <p
                  className="test-card-device-hint"
                >
                  {t('notificationDeviceHint')}
                </p>
              </div>
            </div>

            <div
              className="settings-info notification-active-info"
            >
              <strong>✅ {t('notificationsActive')}</strong>
              <p style={{ marginTop: '0.5rem' }}>
                {t('activeNotificationsHint')}
              </p>
            </div>
          </>
        )}
      </div>


    </div>
  );
}
