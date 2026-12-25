import { useState } from 'react';
import { Alert, Button, FormField, Modal } from './ui';
import { useAuth } from '../contexts/AuthContext';
import { PHOTOS_PER_VEHICLE_CAP, TOTAL_BYTES_CAP } from '../services/photoService';
import '../styles/ReceiptCapModal.css';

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

  const handleWaitlist = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // For v1 we just persist to localStorage; a future version posts to a cloud function.
    const existing: string[] = JSON.parse(localStorage.getItem('receipt_waitlist') || '[]');
    if (!existing.includes(email)) {
      existing.push(email);
      localStorage.setItem('receipt_waitlist', JSON.stringify(existing));
    }
    setSubmitted(true);
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Storage limit reached"
      description={`You've hit the free-tier limit of ${limitLabel}.`}
      size="md"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="receipt-cap-modal">
        <p>
          We're working on a premium tier with higher limits. Join the waitlist to get early access:
        </Alert>

        {submitted ? (
          <Alert variant="success" className="receipt-cap-modal__success">
            ✓ You're on the list! We'll notify you at <strong>{email}</strong>.
          </p>
        ) : (
          <form onSubmit={handleWaitlist} className="receipt-cap-modal__form">
            <FormField id="receipt-waitlist-email" label="Email address" required>
              <input
                type="email"
                placeholder="your@email.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </FormField>
            <Button type="submit">Join waitlist</Button>
          </form>
        )}
      </div>
    </Modal>
  );
}
