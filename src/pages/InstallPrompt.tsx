import { useState, useEffect } from 'react';
import { isAppInstalled } from '../services/firebase';
import Button from '../components/ui/Button';

export default function InstallPrompt() {
  const [showPrompt, setShowPrompt] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);

  useEffect(() => {
    // Check if already installed
    if (isAppInstalled()) {
      return;
    }

    // Detect iOS
    const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsIOS(iOS);

    // Detect Android
    const android = /Android/.test(navigator.userAgent);
    setIsAndroid(android);

    // Check if user has dismissed the prompt before
    const dismissed = localStorage.getItem('installPromptDismissed');
    if (!dismissed) {
      setShowPrompt(true);
    }
  }, []);

  const handleDismiss = () => {
    setShowPrompt(false);
    localStorage.setItem('installPromptDismissed', 'true');
  };

  const handleNeverShow = () => {
    setShowPrompt(false);
    localStorage.setItem('installPromptDismissed', 'permanent');
  };

  if (!showPrompt) {
    return null;
  }

  return (
    <div className="install-prompt-overlay">
      <div className="install-prompt">
        <Button
          className="close-btn"
          variant="ghost"
          size="sm"
          type="button"
          aria-label="Close install prompt"
          onClick={handleDismiss}
        >
          ×
        </Button>

        <div className="install-icon">📱</div>
        <h3>Install Oil Change Reminder</h3>
        <p>Get the best experience and enable push notifications!</p>

        {isIOS && (
          <div className="install-instructions">
            <p>
              <strong>To install on iOS:</strong>
            </p>
            <ol>
              <li>
                Tap the Share button <span className="icon">⎙</span>
              </li>
              <li>Scroll and tap "Add to Home Screen"</li>
              <li>Tap "Add" in the top right</li>
            </ol>
            <p className="note">
              💡 Push notifications only work after installing to your home screen
            </p>
          </div>
        )}

        {isAndroid && (
          <div className="install-instructions">
            <p>
              <strong>To install on Android:</strong>
            </p>
            <ol>
              <li>
                Tap the menu button <span className="icon">⋮</span>
              </li>
              <li>Tap "Install app" or "Add to Home screen"</li>
              <li>Follow the prompts</li>
            </ol>
          </div>
        )}

        {!isIOS && !isAndroid && (
          <div className="install-instructions">
            <p>
              <strong>To install:</strong>
            </p>
            <p>Look for the install icon in your browser's address bar</p>
          </div>
        )}

        <div className="prompt-actions">
          <Button variant="secondary" onClick={handleNeverShow}>
            Don't show again
          </Button>
          <Button variant="primary" onClick={handleDismiss}>
            Got it
          </Button>
        </div>
      </div>

      <style>{`
        .install-prompt-overlay {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background-color: rgba(0, 0, 0, 0.6);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 2000;
          padding: 1rem;
          animation: fadeIn 0.3s ease-in;
        }

        @keyframes fadeIn {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }

        .install-prompt {
          background: white;
          border-radius: 16px;
          padding: 2rem;
          max-width: 440px;
          width: 100%;
          box-shadow: 0 10px 40px rgba(0, 0, 0, 0.3);
          position: relative;
          animation: slideUp 0.3s ease-out;
        }

        @keyframes slideUp {
          from {
            transform: translateY(20px);
            opacity: 0;
          }
          to {
            transform: translateY(0);
            opacity: 1;
          }
        }

        .install-prompt .ui-button.close-btn {
          position: absolute;
          top: 1rem;
          right: 1rem;
          background: none;
          border: none;
          font-size: 2rem;
          line-height: 1;
          cursor: pointer;
          color: #999;
          padding: 0;
          min-width: 32px;
          min-height: 32px;
          border: none;
          border-radius: 0;
          font-size: 2rem;
          font-weight: 400;
          width: 32px;
          height: 32px;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: color 0.2s;
        }

        .install-prompt .ui-button.close-btn:hover:not(:disabled) {
          color: #333;
          background: transparent;
          box-shadow: none;
          transform: none;
        }

        .install-icon {
          font-size: 3rem;
          text-align: center;
          margin-bottom: 1rem;
        }

        .install-prompt h3 {
          color: #333;
          margin-bottom: 0.5rem;
          text-align: center;
          font-size: 1.5rem;
        }

        .install-prompt > p {
          text-align: center;
          color: #666;
          margin-bottom: 1.5rem;
        }

        .install-instructions {
          background-color: #f8f9fa;
          border-radius: 8px;
          padding: 1.25rem;
          margin-bottom: 1.5rem;
        }

        .install-instructions p {
          margin-bottom: 0.75rem;
          color: #333;
        }

        .install-instructions ol {
          margin: 0.75rem 0 0 1.25rem;
          padding: 0;
          color: #555;
        }

        .install-instructions li {
          margin-bottom: 0.5rem;
          line-height: 1.5;
        }

        .install-instructions .icon {
          display: inline-block;
          background-color: #e0e0e0;
          padding: 0.125rem 0.5rem;
          border-radius: 4px;
          font-weight: bold;
          margin-left: 0.25rem;
        }

        .install-instructions .note {
          margin-top: 1rem;
          font-size: 0.875rem;
          color: #646cff;
          font-style: italic;
          margin-bottom: 0;
        }

        .prompt-actions {
          display: flex;
          gap: 1rem;
        }

        .prompt-actions button {
          flex: 1;
        }

        @media (max-width: 480px) {
          .install-prompt {
            padding: 1.5rem;
          }

          .install-prompt h3 {
            font-size: 1.25rem;
          }

          .prompt-actions {
            flex-direction: column-reverse;
          }
        }
      `}</style>
    </div>
  );
}
