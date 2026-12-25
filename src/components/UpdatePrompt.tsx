import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import toast from 'react-hot-toast';
import { Button } from '../components/ui';
import { APP_VERSION_INFO, consumeVersionChange, fetchDeployedVersion } from '../utils/appVersion';

export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

export default function UpdatePrompt() {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [nextVersion, setNextVersion] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, swRegistration) {
      if (swRegistration) setRegistration(swRegistration);
    },
    onRegisterError(error) {
      console.error('Service worker registration failed:', error);
    },
  });

  useEffect(() => {
    const previous = consumeVersionChange();
    if (previous) {
      toast.success(`Updated to v${APP_VERSION_INFO.version}`);
    }
  }, []);

  // Browsers only re-check the service worker on navigation, so poll for long-lived sessions.
  useEffect(() => {
    if (!registration) return;

    const checkForUpdate = () => {
      if (registration.installing || !navigator.onLine) return;
      registration.update().catch(() => {
        /* transient network failure; retry on next tick */
      });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    };

    const intervalId = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', checkForUpdate);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', checkForUpdate);
    };
  }, [registration]);

  useEffect(() => {
    if (!needRefresh) return;
    let cancelled = false;
    fetchDeployedVersion().then((info) => {
      if (!cancelled && info && info.version !== APP_VERSION_INFO.version) {
        setNextVersion(info.version);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [needRefresh]);

  if (!needRefresh) return null;

  const handleUpdate = async () => {
    setIsUpdating(true);
    try {
      await updateServiceWorker(true);
    } catch (error) {
      console.error('Failed to activate the new version:', error);
      setIsUpdating(false);
      toast.error('Update failed. Please reload the app.');
    }
  };

  return (
    <div className="update-prompt" role="status" aria-live="polite" data-testid="update-prompt">
      <span className="update-prompt-icon" aria-hidden="true">
        🚀
      </span>
      <span className="update-prompt-text">
        {nextVersion ? `New version v${nextVersion} available` : 'A new version is available'}
      </span>
      <div className="update-prompt-actions">
        <Button
          type="button"
          variant="primary"
          className="update-prompt-btn primary"
          onClick={handleUpdate}
          disabled={isUpdating}
          data-testid="update-prompt-reload"
        >
          {isUpdating ? 'Updating…' : 'Update'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="update-prompt-btn"
          onClick={() => setNeedRefresh(false)}
          disabled={isUpdating}
          data-testid="update-prompt-dismiss"
        >
          Later
        </Button>
      </div>
    </div>
  );
}
