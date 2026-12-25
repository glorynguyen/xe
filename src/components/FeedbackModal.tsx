import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../services/firebase';
import { addDoc, collection, Timestamp } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { Alert, Button, FormField, Modal } from './ui';
import './FeedbackModal.css';

interface FeedbackModalProps {
  onClose: () => void;
}

export default function FeedbackModal({ onClose }: FeedbackModalProps) {
  const { user } = useAuth();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user) {
      setError('Please sign in to submit feedback.');
      return;
    }
    if (!title.trim() || !description.trim()) {
      setError('Please fill in title and description');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await addDoc(collection(db, 'feedback'), {
        userId: user.uid,
        title: title.trim(),
        description: description.trim(),
        email: email.trim() || null,
        timestamp: Timestamp.now(),
      });

      toast.success('Thank you for your feedback! 🚀');
      onClose();
    } catch (err) {
      console.error('Feedback submission error:', err);
      setError('Failed to submit feedback. Please try again.');
      toast.error('Failed to submit feedback');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Share Your Feedback"
      description="Your feedback helps us improve—anonymous unless you provide email."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" form="feedback-submission-form" loading={loading}>
            {loading ? 'Submitting...' : 'Submit Feedback'}
          </Button>
        </>
      }
    >
      <form
        id="feedback-submission-form"
        className="feedback-modal__form"
        aria-label="Feedback form"
        onSubmit={handleSubmit}
      >
        <FormField id="feedback-title" label="Title" required>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g., New Feature Idea"
            required
            disabled={loading}
          />
        </FormField>

        <FormField id="feedback-description" label="Description" required>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Tell us more about your idea or feedback..."
            rows={5}
            required
            disabled={loading}
          />
        </FormField>

        <FormField id="feedback-email" label="Email (optional)">
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="For follow-up if needed"
            disabled={loading}
          />
        </FormField>

        {error && <Alert variant="error" className="feedback-modal__error">{error}</Alert>}
      </form>
    </Modal>
  );
}
