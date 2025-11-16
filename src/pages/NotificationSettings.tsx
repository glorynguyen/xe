import { useState, useEffect } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../services/firebase';
import { useAuth } from '../contexts/AuthContext';
import { requestNotificationPermission } from '../services/firebase';

interface NotificationSettingsProps {
  onNavigate: (page: 'dashboard') => void;
}

export default function NotificationSettings({ onNavigate }: NotificationSettingsProps) {
  const { user } = useAuth();
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<NotificationPermission>('default');

  useEffect(() => {
    // Check current notification permission status
    if ('Notification' in window) {
      setPermissionStatus(Notification.permission);
      setNotificationsEnabled(Notification.permission === 'granted');
    }
  }, []);

  const handleToggleNotifications = async () => {
    if (!user) return;

    setLoading(true);
    setError(null);

    try {
      if (notificationsEnabled) {
        // User wants to disable notifications
        setNotificationsEnabled(false);

        // Update user document to remove FCM token
        await updateDoc(doc(db, 'users', user.uid), {
          fcmToken: null,
          notificationsEnabled: false
        });

        alert('Notifications disabled. You can re-enable them anytime.');
      } else {
        // User wants to enable notifications
        // Request permission and get FCM token
        const token = await requestNotificationPermission();

        if (token) {
          // Permission granted, save token
          await updateDoc(doc(db, 'users', user.uid), {
            fcmToken: token,
            notificationsEnabled: true
          });

          setNotificationsEnabled(true);
          setPermissionStatus('granted');
          alert('Notifications enabled successfully! You\'ll receive reminders for oil changes.');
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

  const handleOpenSystemSettings = () => {
    if (permissionStatus === 'denied') {
      alert(
        'Notifications are blocked in your browser settings.\n\n' +
        'To enable:\n' +
        '1. Click the lock icon in the address bar\n' +
        '2. Find "Notifications" permission\n' +
        '3. Change it to "Allow"\n' +
        '4. Refresh this page'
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
            Get timely reminders when it's time to change your vehicle's oil.
            Notifications work even when the app is closed.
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
        </div>

        <div className="settings-info" style={{ marginTop: '2rem' }}>
          <h3>📱 Platform Notes</h3>
          <ul style={{ marginLeft: '1.25rem', lineHeight: '1.8' }}>
            <li>
              <strong>iOS Safari:</strong> Add this app to your home screen first, then enable notifications
            </li>
            <li>
              <strong>Android Chrome:</strong> Notifications work immediately after permission is granted
            </li>
            <li>
              <strong>Desktop:</strong> Make sure browser notifications are enabled in your system settings
            </li>
          </ul>
        </div>

        {notificationsEnabled && (
          <div className="settings-info" style={{ marginTop: '2rem', backgroundColor: '#e7f5e7' }}>
            <strong>✅ You're all set!</strong>
            <p style={{ marginTop: '0.5rem' }}>
              We'll notify you when your vehicles are due for an oil change based on
              the intervals you've set for each vehicle.
            </p>
          </div>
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

        @media (max-width: 768px) {
          .toggle-row {
            flex-direction: column;
            align-items: flex-start;
          }

          .toggle-switch {
            align-self: flex-end;
          }
        }
      `}</style>
    </div>
  );
}