import { useState, useEffect } from 'react';
import { Alert } from './ui';

export default function OfflineIndicator() {
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [showBanner, setShowBanner] = useState(!navigator.onLine);

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      // Keep banner briefly to show "Back online" message
      setTimeout(() => setShowBanner(false), 3000);
    };

    const handleOffline = () => {
      setIsOffline(true);
      setShowBanner(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (!showBanner) return null;

  return (
    <Alert
      variant={isOffline ? 'error' : 'success'}
      className={`offline-indicator ${isOffline ? 'offline' : 'online'}`}
    >
      <span className="offline-indicator-icon" aria-hidden="true">
        {isOffline ? '⚡' : '✓'}
      </span>
      <span className="offline-indicator-text">
        {isOffline ? 'You are offline. Changes will sync when reconnected.' : 'Back online!'}
      </span>
    </Alert>
  );
}
