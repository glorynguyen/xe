import { useState } from 'react';
import { SyncService } from '../services/syncService';
import { AuthUser } from '../types';

interface DataSyncModalProps {
  user: AuthUser;
  onComplete: () => void;
  onCancel: () => void;
}

export default function DataSyncModal({ user, onComplete, onCancel }: DataSyncModalProps) {
  const [selectedOption, setSelectedOption] = useState<
    'keep-local' | 'keep-cloud' | 'merge' | null
  >(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSync = async () => {
    if (!selectedOption) return;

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

  return (
    <div className="modal-overlay sync-modal-overlay">
      <div className="modal sync-modal">
        <div className="sync-modal-header">
          <h2>🔄 Sync Your Data</h2>
          <p>We found data both on this device and in the cloud. How would you like to proceed?</p>
        </div>

        <div className="sync-options">
          <div
            className={`sync-option ${selectedOption === 'keep-local' ? 'selected' : ''}`}
            onClick={() => setSelectedOption('keep-local')}
          >
            <div className="option-icon">📱</div>
            <div className="option-content">
              <h3>Keep Device Data</h3>
              <p>
                Upload data from this device to the cloud. <strong>This will replace</strong> any
                existing cloud data.
              </p>
              <small>✅ Best if this device has your latest information</small>
            </div>
            <div className="option-radio">
              <input
                type="radio"
                checked={selectedOption === 'keep-local'}
                onChange={() => setSelectedOption('keep-local')}
              />
            </div>
          </div>

          <div
            className={`sync-option ${selectedOption === 'keep-cloud' ? 'selected' : ''}`}
            onClick={() => setSelectedOption('keep-cloud')}
          >
            <div className="option-icon">☁️</div>
            <div className="option-content">
              <h3>Keep Cloud Data</h3>
              <p>
                Download data from the cloud to this device. <strong>This will replace</strong> data
                on this device.
              </p>
              <small>✅ Best if you've been using another device</small>
            </div>
            <div className="option-radio">
              <input
                type="radio"
                checked={selectedOption === 'keep-cloud'}
                onChange={() => setSelectedOption('keep-cloud')}
              />
            </div>
          </div>

          <div
            className={`sync-option ${selectedOption === 'merge' ? 'selected' : ''}`}
            onClick={() => setSelectedOption('merge')}
          >
            <div className="option-icon">🔀</div>
            <div className="option-content">
              <h3>Merge Both (Recommended)</h3>
              <p>
                Combine data from both sources.{' '}
                <strong>Duplicates will be automatically detected</strong> and the most recent
                version kept.
              </p>
              <small>✅ Best option if you're unsure</small>
            </div>
            <div className="option-radio">
              <input
                type="radio"
                checked={selectedOption === 'merge'}
                onChange={() => setSelectedOption('merge')}
              />
            </div>
          </div>
        </div>

        {error && <div className="sync-error">⚠️ {error}</div>}

        <div className="sync-modal-actions">
          <button className="btn-secondary" onClick={onCancel} disabled={syncing}>
            Cancel
          </button>
          <button
            className="btn-primary"
            onClick={handleSync}
            disabled={!selectedOption || syncing}
          >
            {syncing ? (
              <>
                <span className="spinner-small"></span>
                Syncing...
              </>
            ) : (
              'Continue'
            )}
          </button>
        </div>
      </div>

      <style>{`
        .sync-modal-overlay {
          background-color: rgba(0, 0, 0, 0.7);
        }

        .sync-modal {
          max-width: 600px;
          max-height: 90vh;
          overflow-y: auto;
        }

        .sync-modal-header {
          text-align: center;
          margin-bottom: 2rem;
        }

        .sync-modal-header h2 {
          margin-bottom: 0.5rem;
          color: #333;
        }

        .sync-modal-header p {
          color: #666;
          font-size: 0.95rem;
        }

        .sync-options {
          display: flex;
          flex-direction: column;
          gap: 1rem;
          margin-bottom: 1.5rem;
        }

        .sync-option {
          display: flex;
          gap: 1rem;
          align-items: start;
          padding: 1.25rem;
          border: 2px solid #e0e0e0;
          border-radius: 12px;
          cursor: pointer;
          transition: all 0.2s;
          background-color: #f8f9fa;
        }

        .sync-option:hover {
          border-color: #646cff;
          background-color: #fff;
        }

        .sync-option.selected {
          border-color: #646cff;
          background-color: #f0f4ff;
          box-shadow: 0 2px 8px rgba(100, 108, 255, 0.2);
        }

        .option-icon {
          font-size: 2rem;
          flex-shrink: 0;
        }

        .option-content {
          flex: 1;
        }

        .option-content h3 {
          margin: 0 0 0.5rem 0;
          color: #333;
          font-size: 1.1rem;
        }

        .option-content p {
          margin: 0 0 0.5rem 0;
          color: #555;
          font-size: 0.9rem;
          line-height: 1.5;
        }

        .option-content small {
          color: #666;
          font-size: 0.85rem;
          display: block;
          margin-top: 0.5rem;
        }

        .option-radio {
          flex-shrink: 0;
          display: flex;
          align-items: center;
        }

        .option-radio input[type="radio"] {
          width: 20px;
          height: 20px;
          cursor: pointer;
        }

        .sync-error {
          background-color: #ffe0e0;
          color: #cc0000;
          padding: 1rem;
          border-radius: 8px;
          margin-bottom: 1rem;
          text-align: center;
        }

        .sync-modal-actions {
          display: flex;
          gap: 1rem;
          justify-content: flex-end;
        }

        .spinner-small {
          display: inline-block;
          width: 14px;
          height: 14px;
          border: 2px solid rgba(255, 255, 255, 0.3);
          border-top-color: white;
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
          margin-right: 0.5rem;
          vertical-align: middle;
        }

        @keyframes spin {
          to { transform: rotate(360deg); }
        }

        @media (max-width: 640px) {
          .sync-modal {
            padding: 1.5rem;
          }

          .sync-option {
            padding: 1rem;
          }

          .option-icon {
            font-size: 1.5rem;
          }

          .sync-modal-actions {
            flex-direction: column-reverse;
          }

          .sync-modal-actions button {
            width: 100%;
          }
        }
      `}</style>
    </div>
  );
}
