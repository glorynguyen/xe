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
              <strong>{t('enablePushNotifications')}</strong>
              <p className="toggle-description">
                {t('receiveAlerts')} {notificationsEnabled ? `✓ ${t('enabled')}` : `✗ ${t('disabled')}`}
              </p>
            </div>
            <label className="toggle-switch">
              <Checkbox
                checked={notificationsEnabled}
                onChange={handleToggleNotifications}
                disabled={loading || permissionStatus === 'denied'}
              />
              <span className="toggle-slider"></span>
            </label>
          </div>

          {permissionStatus === 'denied' && (
            <Alert variant="warning" className="alert alert-warning" style={{ marginTop: '1rem' }}>
              <strong>⚠️ {t('notificationsBlocked')}</strong>
              <p>{t('blockedInstructions')}</p>
              <Button
                variant="secondary"
                size="sm"
                className="btn-secondary btn-small"
                onClick={handleOpenSystemSettings}
                style={{ marginTop: '0.5rem' }}
              >
                {t('viewInstructions')}
              </Button>
            </Alert>
          )}

          {error && (
            <Alert variant="error" className="alert alert-danger" style={{ marginTop: '1rem' }}>
              {error}
            </Alert>
          )}

          {successMessage && (
            <Alert variant="success" className="alert alert-success" style={{ marginTop: '1rem' }}>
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
            style={{ width: '100%' }}
          >
            {savingTiming ? t('saving') : t('saveReminderTiming')}
          </Button>
        </div>

        <div className="settings-info" style={{ marginTop: '2rem' }}>
          <h3>📱 {t('platformNotes')}</h3>
          <ul style={{ marginLeft: '1.25rem', lineHeight: '1.8' }}>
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
            <div className="test-notification-section" style={{ marginTop: '2rem' }}>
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
                  style={{ width: '100%', marginTop: '1rem' }}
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
                  style={{
                    fontSize: '0.875rem',
                    color: '#888',
                    marginTop: '0.75rem',
                    textAlign: 'center',
                  }}
                >
                  {t('notificationDeviceHint')}
                </p>
              </div>
            </div>

            <div
              className="settings-info"
              style={{ marginTop: '2rem', backgroundColor: '#e7f5e7' }}
            >
              <strong>✅ {t('notificationsActive')}</strong>
              <p style={{ marginTop: '0.5rem' }}>
                {t('activeNotificationsHint')}
              </p>
            </div>
          </>
        )}
      </div>

      <style>{`
        /* Keep legacy form spacing and label typography while using FormField. */
        .notification-form-field {
          gap: 0;
        }

        .notification-form-field .ui-form-field__label {
          color: var(--text-primary);
          font-size: inherit;
          font-weight: 500;
        }

        .notification-toggle-container {
          background-color: #f8f9fa;
          padding: 1.5rem;
          border-radius: 8px;
          margin-top: 1.5rem;
        }

        .toggle-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 1rem;
        }

        .toggle-info {
          flex: 1;
        }

        .toggle-info strong {
          display: block;
          color: #333;
          margin-bottom: 0.25rem;
        }

        .toggle-description {
          font-size: 0.875rem;
          color: #666;
          margin: 0;
        }

        .toggle-switch {
          position: relative;
          display: inline-block;
          width: 60px;
          height: 34px;
          flex-shrink: 0;
        }

        .toggle-switch .ui-checkbox {
          opacity: 0;
          width: 0;
          height: 0;
        }

        .toggle-switch .ui-checkbox:disabled {
          opacity: 0;
        }

        .toggle-switch .ui-checkbox:focus-visible {
          outline: none;
        }

        .toggle-switch .ui-checkbox:focus-visible + .toggle-slider {
          outline: 2px solid var(--focus-ring, var(--primary-color));
          outline-offset: 2px;
        }

        .toggle-slider {
          position: absolute;
          cursor: pointer;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background-color: #ccc;
          transition: 0.4s;
          border-radius: 34px;
        }

        .toggle-slider:before {
          position: absolute;
          content: "";
          height: 26px;
          width: 26px;
          left: 4px;
          bottom: 4px;
          background-color: white;
          transition: 0.4s;
          border-radius: 50%;
        }

        input:checked + .toggle-slider {
          background-color: #646cff;
        }

        input:disabled + .toggle-slider {
          background-color: #ddd;
          cursor: not-allowed;
        }

        input:checked + .toggle-slider:before {
          transform: translateX(26px);
        }

        .settings-info h3 {
          color: #333;
          margin-bottom: 0.5rem;
          font-size: 1.1rem;
        }

        .settings-info ul {
          margin: 0.5rem 0 0 1.25rem;
          padding: 0;
        }

        .settings-info li {
          margin-bottom: 0.5rem;
          color: #555;
        }

        .test-notification-section {
          margin-top: 2rem;
        }

        .test-card {
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          color: white;
          padding: 2rem;
          border-radius: 12px;
          box-shadow: 0 4px 12px rgba(102, 126, 234, 0.3);
        }

        .test-card-header {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          margin-bottom: 1rem;
        }

        .test-icon {
          font-size: 2rem;
        }

        .test-card h3 {
          color: white;
          margin: 0;
          font-size: 1.25rem;
        }

        .test-card p {
          color: rgba(255, 255, 255, 0.9);
          margin: 0;
          line-height: 1.6;
        }

        .test-card .btn-primary {
          background-color: white;
          color: #667eea;
          font-weight: 600;
          transition: transform 0.2s, box-shadow 0.2s;
        }

        .test-card .btn-primary:hover:not(:disabled) {
          transform: translateY(-2px);
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2);
          background-color: white;
        }

        .test-card .btn-primary:disabled {
          background-color: rgba(255, 255, 255, 0.7);
          color: #667eea;
          cursor: not-allowed;
        }

        .spinner-small {
          display: inline-block;
          width: 14px;
          height: 14px;
          border: 2px solid rgba(102, 126, 234, 0.3);
          border-top-color: #667eea;
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
          margin-right: 0.5rem;
          vertical-align: middle;
        }

        @keyframes spin {
          to { transform: rotate(360deg); }
        }

        .alert-success {
          background-color: #d4edda;
          color: #155724;
          border: 1px solid #c3e6cb;
        }

        .alert-danger {
          background-color: #ffe0e0;
          color: #cc0000;
          border: 1px solid #ffcccc;
        }

        .alert-warning {
          background-color: #fff3cd;
          color: #856404;
          border: 1px solid #ffeaa7;
        }

        .alert {
          padding: 0.75rem 1rem;
          border-radius: 6px;
          margin-bottom: 0.5rem;
        }

        .alert strong {
          display: block;
          margin-bottom: 0.25rem;
        }

        .alert p {
          font-size: 0.875rem;
          margin: 0.5rem 0 0 0;
        }

        @media (max-width: 768px) {
          .toggle-row {
            flex-direction: column;
            align-items: flex-start;
          }

          .toggle-switch {
            align-self: flex-end;
          }

          .test-card {
            padding: 1.5rem;
          }
        }
      `}</style>
    </div>
  );
}
