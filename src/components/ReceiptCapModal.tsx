import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { PHOTOS_PER_VEHICLE_CAP, TOTAL_BYTES_CAP } from '../services/photoService';

interface ReceiptCapModalProps {
  reason: 'vehicle-cap' | 'total-cap';
  onClose: () => void;
}

export default function ReceiptCapModal({ reason, onClose }: ReceiptCapModalProps) {
  const { user } = useAuth();
  const [email, setEmail] = useState(user?.email ?? '');
  const [submitted, setSubmitted] = useState(false);

  const limitLabel =
    reason === 'vehicle-cap'
      ? `${PHOTOS_PER_VEHICLE_CAP} photos per vehicle`
      : `${Math.round(TOTAL_BYTES_CAP / 1024 / 1024)} MB total storage`;

  const handleWaitlist = (e: React.FormEvent) => {
    e.preventDefault();
    // For v1 we just persist to localStorage; a future version posts to a cloud function.
    const existing: string[] = JSON.parse(localStorage.getItem('receipt_waitlist') || '[]');
    if (!existing.includes(email)) {
      existing.push(email);
      localStorage.setItem('receipt_waitlist', JSON.stringify(existing));
    }
    setSubmitted(true);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-content cap-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Storage limit reached</h2>
        <p>
          You've hit the free-tier limit of <strong>{limitLabel}</strong>.
        </p>
        <p>
          We're working on a premium tier with higher limits. Join the waitlist to get early access:
        </p>

        {submitted ? (
          <p className="cap-modal-success">
            ✓ You're on the list! We'll notify you at <strong>{email}</strong>.
          </p>
        ) : (
          <form onSubmit={handleWaitlist} className="cap-modal-form">
            <input
              type="email"
              placeholder="your@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="cap-modal-input"
            />
            <button type="submit" className="btn-primary">
              Join waitlist
            </button>
          </form>
        )}

        <button type="button" className="btn-secondary cap-modal-close" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
