import { useState } from 'react';
import { Alert, Button, Modal } from './ui';
import { SyncService } from '../services/syncService';
import { AuthUser } from '../types';
import '../styles/DataSyncModal.css';

interface DataSyncModalProps {
  user: AuthUser;
  onComplete: () => void;
  onCancel: () => void;
}

export default function DataSyncModal({ user, onComplete, onCancel }: DataSyncModalProps) {
  const [selectedOption, setSelectedOption] = useState<
    'keep-local' | 'keep-cloud' | null
  >(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSync = async () => {
    if (!selectedOption || syncing) return;

    setSyncing(true);
    setError(null);

    try {
      const syncService = new SyncService(user.uid);
      await syncService.handleDataConflict(selectedOption);

      // Show success and close
      setTimeout(() => {
        onComplete();
      }, 1000);
    } catch (err) {
      console.error('Sync error:', err);
      setError('Failed to sync data. Please try again.');
    } finally {
      setSyncing(false);
    }
  };

  const handleClose = () => {
    if (!syncing) onCancel();
  };

  return (
    <Modal
      isOpen
      onClose={handleClose}
      title="🔄 Sync Your Data"
      description="We found data on this device. Some older records may not be linked to an account. Choose how to handle them. You can defer this choice; account-owned data will still sync."
      size="lg"
      closeOnBackdrop={!syncing}
      closeOnEscape={!syncing}
      footer={
        <>
          <Button variant="secondary" onClick={handleClose} disabled={syncing}>
            Cancel
          </Button>
          <Button onClick={handleSync} disabled={!selectedOption || syncing} loading={syncing}>
            {syncing ? 'Syncing...' : 'Continue'}
          </Button>
        </>
      }
    >
      <div className="sync-options" role="radiogroup" aria-label="Data sync strategy">
        <div
          className={`sync-option ${selectedOption === 'keep-local' ? 'selected' : ''}`}
          onClick={() => !syncing && setSelectedOption('keep-local')}
        >
          <div className="option-icon" aria-hidden="true">📱</div>
          <div className="option-content">
            <h3>Claim Device Data</h3>
            <p>
              Assign unclaimed legacy data to this account. Sync-supported records are uploaded; local-only fuel, parts and older oil-change data stay on this device.
            </p>
            <small>✅ Only choose this if the device data belongs to you</small>
          </div>
          <div className="option-radio">
            <input
              type="radio"
              name="data-sync-strategy"
              aria-label="Claim Device Data"
              checked={selectedOption === 'keep-local'}
              disabled={syncing}
              onChange={() => setSelectedOption('keep-local')}
            />
          </div>
        </div>

        <div
          className={`sync-option ${selectedOption === 'keep-cloud' ? 'selected' : ''}`}
          onClick={() => !syncing && setSelectedOption('keep-cloud')}
        >
          <div className="option-icon" aria-hidden="true">☁️</div>
          <div className="option-content">
            <h3>Keep Cloud Data</h3>
            <p>
              Download this account's cloud data to this device. Other accounts' data and
              unclaimed legacy data are preserved.
            </p>
            <small>✅ Best if you've been using another device</small>
          </div>
          <div className="option-radio">
            <input
              type="radio"
              name="data-sync-strategy"
              aria-label="Keep Cloud Data"
              checked={selectedOption === 'keep-cloud'}
              disabled={syncing}
              onChange={() => setSelectedOption('keep-cloud')}
            />
          </div>
        </div>

        <div className="sync-option sync-option-disabled" aria-disabled="true">
          <div className="option-icon" aria-hidden="true">🔀</div>
          <div className="option-content">
            <h3>Merge Both (Unavailable)</h3>
            <p>
              Merge is disabled until all related records can be reconciled safely.
            </p>
            <small>We will not risk silently dropping or duplicating your records.</small>
          </div>
          <div className="option-radio">
            <input type="radio" aria-label="Merge Both (Unavailable)" checked={false} disabled readOnly />
          </div>
        </div>
      </div>

      {error && <Alert variant="error" className="sync-error">⚠️ {error}</Alert>}
    </Modal>
  );
}
