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
      setError('Please sign in to enable notifications');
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

        setSuccessMessage('Notifications disabled successfully.');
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
          setSuccessMessage('🎉 Notifications enabled! Click "Send Test Notification" to verify.');
        } else {
          // Permission denied or not available
          setError('Unable to enable notifications. Please check your browser settings.');
          setPermissionStatus(Notification.permission);
        }
      }
    } catch (err) {
      console.error('Error toggling notifications:', err);
      setError('Failed to update notification settings. Please try again.');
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

      setSuccessMessage('Reminder timing saved successfully.');
    } catch (err) {
      console.error('Error saving reminder timing:', err);
      setError('Failed to save reminder timing. Please try again.');
    } finally {
      setSavingTiming(false);
    }
  };

  const handleTestNotification = async () => {
    if (!('Notification' in window)) {
      setError('Notifications are not supported on this browser');
      return;
    }

    if (Notification.permission !== 'granted') {
      setError('Notification permission not granted. Please enable notifications first.');
      return;
    }

    setTestingNotification(true);
    setError(null);
    setSuccessMessage(null);

    try {
      // Create a test notification
      const notification = new Notification('🛢️ OilReminder Test', {
        body: "Success! Your notifications are working perfectly. You'll receive reminders when oil changes are due.",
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
        setSuccessMessage('✅ Test notification sent! Check your notification center.');
        setTestingNotification(false);
      }, 500);
    } catch (err) {
      console.error('Error sending test notification:', err);
      setError('Failed to send test notification. Please try again.');
      setTestingNotification(false);
    }
  };

  const handleOpenSystemSettings = () => {
    if (permissionStatus === 'denied') {
      alert(
        'Notifications are blocked in your browser settings.\n\n' +
          'To enable:\n' +
          '1. Click the lock icon in the address bar\n' +
          '2. Find "Notifications" permission\n' +
          '3. Change it to "Allow"\n' +
          '4. Refresh this page',
      );
    }
  };

  return (
    <div className="form-page">
      <header className="form-header">
        <button className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← Back
        </button>
        <h1>Notification Settings</h1>
      </header>

      <div className="form-container">
        <div className="settings-info">
          <h3>🔔 Push Notifications</h3>
          <p>
            Get timely reminders when it's time to change your vehicle's oil. Notifications work
            even when the app is closed.
          </p>
        </div>

        <div className="notification-toggle-container">
          <div className="toggle-row">
            <div className="toggle-info">
              <strong>Enable Push Notifications</strong>
              <p className="toggle-description">
                Receive alerts {notificationsEnabled ? '✓ Enabled' : '✗ Disabled'}
              </p>
            </div>
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={notificationsEnabled}
                onChange={handleToggleNotifications}
                disabled={loading || permissionStatus === 'denied'}
              />
              <span className="toggle-slider"></span>
            </label>
          </div>

          {permissionStatus === 'denied' && (
            <div className="alert alert-warning" style={{ marginTop: '1rem' }}>
              <strong>⚠️ Notifications Blocked</strong>
              <p>You've blocked notifications for this site. To enable them:</p>
              <button
                className="btn-secondary btn-small"
                onClick={handleOpenSystemSettings}
                style={{ marginTop: '0.5rem' }}
              >
                View Instructions
              </button>
            </div>
          )}

          {error && (
            <div className="alert alert-danger" style={{ marginTop: '1rem' }}>
              {error}
            </div>
          )}

          {successMessage && (
            <div className="alert alert-success" style={{ marginTop: '1rem' }}>
              {successMessage}
            </div>
          )}
        </div>

        <div className="reminder-timing-section">
          <div className="settings-info">
            <h3>⏱️ Reminder Timing</h3>
            <p>
              Choose when maintenance should count as due soon across dashboard cards, summaries,
              and notification planning.
            </p>
          </div>

          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="days-before-reminder">Days before due date</label>
              <input
                id="days-before-reminder"
                type="number"
                min="0"
                max="365"
                value={reminderPreferences.daysBeforeReminder}
                onChange={(event) =>
                  handleReminderTimingChange('daysBeforeReminder', event.target.value)
                }
              />
            </div>

            <div className="form-group">
              <label htmlFor="km-before-reminder">
                {distanceLabel === 'km' ? 'Kilometers' : 'Miles'} before due
              </label>
              <input
                id="km-before-reminder"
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
            </div>

            <div className="form-group">
              <label htmlFor="document-expiry-reminder">Days before document expiry</label>
              <input
                id="document-expiry-reminder"
                type="number"
                min="0"
                max="365"
                value={reminderPreferences.documentExpiryReminderDays ?? 30}
                onChange={(event) =>
                  handleReminderTimingChange('documentExpiryReminderDays', event.target.value)
                }
              />
            </div>
          </div>

          <button
            className="btn-primary"
            onClick={handleSaveReminderTiming}
            disabled={savingTiming}
            style={{ width: '100%' }}
          >
            {savingTiming ? 'Saving...' : 'Save Reminder Timing'}
          </button>
        </div>

        <div className="settings-info" style={{ marginTop: '2rem' }}>
          <h3>📱 Platform Notes</h3>
          <ul style={{ marginLeft: '1.25rem', lineHeight: '1.8' }}>
            <li>
              <strong>iOS Safari:</strong> Add this app to your home screen first, then enable
              notifications
            </li>
            <li>
              <strong>Android Chrome:</strong> Notifications work immediately after permission is
              granted
            </li>
            <li>
              <strong>Desktop:</strong> Make sure browser notifications are enabled in your system
              settings
            </li>
          </ul>
        </div>

        {notificationsEnabled && (
          <>
            <div className="test-notification-section" style={{ marginTop: '2rem' }}>
              <div className="test-card">
                <div className="test-card-header">
                  <span className="test-icon">🧪</span>
                  <h3>Test Your Notifications</h3>
                </div>
                <p>
                  Send yourself a test notification to make sure everything is working correctly.
                </p>
                <button
                  className="btn-primary"
                  onClick={handleTestNotification}
                  disabled={testingNotification}
                  style={{ width: '100%', marginTop: '1rem' }}
                >
                  {testingNotification ? (
                    <>
                      <span className="spinner-small"></span>
                      Sending...
                    </>
                  ) : (
                    <>🔔 Send Test Notification</>
                  )}
                </button>
                <p
                  style={{
                    fontSize: '0.875rem',
                    color: '#888',
                    marginTop: '0.75rem',
                    textAlign: 'center',
                  }}
                >
                  You should see a notification appear on your device
                </p>
              </div>
            </div>

            <div
              className="settings-info"
              style={{ marginTop: '2rem', backgroundColor: '#e7f5e7' }}
            >
              <strong>✅ Notifications Active</strong>
              <p style={{ marginTop: '0.5rem' }}>
                You'll receive reminders when your vehicles are due for an oil change based on the
                intervals you've set for each vehicle.
              </p>
            </div>
          </>
        )}
      </div>

      <style>{`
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

        .toggle-switch input {
          opacity: 0;
          width: 0;
          height: 0;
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
