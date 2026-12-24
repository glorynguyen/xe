import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { adminService } from '../services/adminService';
import { Feedback, Page } from '../types';
import '../styles/AdminFeedback.css';

interface AdminFeedbackProps {
  onNavigate: (page: Page) => void;
}

const ITEMS_PER_PAGE = 10;

const formatDate = (date?: Date) => {
  if (!date || Number.isNaN(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
};

export default function AdminFeedback({ onNavigate }: AdminFeedbackProps) {
  const { user, profile, profileStatus } = useAuth();
  const isAdmin = profileStatus === 'ready' && profile?.role === 'admin';
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedFeedback, setSelectedFeedback] = useState<Feedback | null>(null);
  const [replySubject, setReplySubject] = useState('');
  const [replyMessage, setReplyMessage] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [replyNotice, setReplyNotice] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailNotice, setTestEmailNotice] = useState<string | null>(null);
  const [testEmailError, setTestEmailError] = useState<string | null>(null);
  const detailDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    async function loadFeedback() {
      if (!isAdmin) return;

      try {
        setFeedback(await adminService.getAllFeedback());
      } catch (err) {
        console.error('Error loading feedback:', err);
        setError('Failed to load feedback. You may not have permission.');
      } finally {
        setLoading(false);
      }
    }

    loadFeedback();
  }, [isAdmin]);

  useEffect(() => {
    const dialog = detailDialogRef.current;
    if (!selectedFeedback || !dialog) return;

    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      // Keeps the details usable in browsers without the dialog API.
      dialog.setAttribute('open', '');
    }
  }, [selectedFeedback]);

  const handleSendReply = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedFeedback?.email || sendingReply) return;

    setSendingReply(true);
    setReplyError(null);
    setReplyNotice(null);
    try {
      await adminService.sendFeedbackReply(
        selectedFeedback.id,
        replySubject.trim(),
        replyMessage.trim(),
      );
      setReplyNotice('Resend accepted the email request. Delivery may take a moment.');
      setReplyMessage('');
    } catch (err) {
      console.error('Error sending feedback reply:', err);
      setReplyError('Could not send the email. Check your connection and admin permissions, then try again.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleSendTestEmail = async () => {
    if (sendingTestEmail || !user?.email) return;
    setSendingTestEmail(true);
    setTestEmailNotice(null);
    setTestEmailError(null);
    try {
      await adminService.sendTestEmail();
      setTestEmailNotice(`Test email accepted by Resend for ${user.email}. Check your inbox and spam folder.`);
    } catch (err) {
      console.error('Error sending test email:', err);
      setTestEmailError('Could not send the test email. Check your connection and admin permissions, then try again.');
    } finally {
      setSendingTestEmail(false);
    }
  };

  const filteredFeedback = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return feedback;

    return feedback.filter((item) =>
      [item.title, item.description, item.email ?? '', item.userId].some((value) =>
        value.toLowerCase().includes(query),
      ),
    );
  }, [feedback, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredFeedback.length / ITEMS_PER_PAGE));
  const paginatedFeedback = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredFeedback.slice(start, start + ITEMS_PER_PAGE);
  }, [currentPage, filteredFeedback]);

  if (profileStatus === 'loading') {
    return <div className="admin-container loading">Loading...</div>;
  }

  if (profileStatus === 'error') {
    return (
      <div className="admin-container error-state">
        <h2>Couldn&apos;t load your profile</h2>
        <p>Check your connection and reload the page to try again.</p>
        <button className="primary-button" onClick={() => onNavigate('dashboard')}>
          Back to Dashboard
        </button>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="admin-container error-state">
        <h2>Access Denied</h2>
        <p>You do not have permission to view this page.</p>
        <button className="primary-button" onClick={() => onNavigate('dashboard')}>
          Back to Dashboard
        </button>
      </div>
    );
  }

  if (loading) {
    return <div className="admin-container loading">Loading feedback...</div>;
  }

  return (
    <main className="admin-container feedback-admin-page" id="content" tabIndex={-1}>
      <header className="admin-header feedback-page-header">
        <button type="button" className="back-button" onClick={() => onNavigate('admin-dashboard')}>
          ← Back
        </button>
        <div className="feedback-page-heading">
          <p className="feedback-page-eyebrow">ADMINISTRATION / USER VOICE</p>
          <h1>Feedback</h1>
          <p>Review suggestions, follow up with users, and keep track of what matters.</p>
        </div>
        <button type="button" className="admin-feedback-link" onClick={() => onNavigate('admin-email-history')}>
          Email history <span aria-hidden="true">↗</span>
        </button>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <section className="feedback-overview" aria-label="Feedback overview">
        <article className="feedback-overview-card feedback-overview-primary">
          <span className="feedback-overview-label">Total submissions</span>
          <strong>{feedback.length}</strong>
          <span className="feedback-overview-caption">All feedback received</span>
        </article>
        <article className="feedback-overview-card">
          <span className="feedback-overview-label">Contactable users</span>
          <strong>{feedback.filter((item) => Boolean(item.email)).length}</strong>
          <span className="feedback-overview-caption">Submissions with an email address</span>
        </article>
        <article className="feedback-overview-card">
          <span className="feedback-overview-label">Anonymous</span>
          <strong>{feedback.filter((item) => !item.email).length}</strong>
          <span className="feedback-overview-caption">No reply address provided</span>
        </article>
      </section>

      <section className="feedback-test-email" aria-labelledby="feedback-test-email-heading">
        <div className="feedback-test-email-copy">
          <span className="feedback-tool-label">EMAIL CONFIGURATION</span>
          <h2 id="feedback-test-email-heading">Test email delivery</h2>
          <p>Verify the reply pipeline by sending a test message to <strong>{user?.email || 'No email address available'}</strong>.</p>
          {testEmailNotice && <p className="feedback-reply-notice" role="status">{testEmailNotice}</p>}
          {testEmailError && <p className="feedback-reply-error" role="alert">{testEmailError}</p>}
        </div>
        <button
          type="button"
          className="primary-button"
          onClick={handleSendTestEmail}
          disabled={sendingTestEmail || !user?.email}
        >
          {sendingTestEmail ? 'Sending…' : 'Send test email'}
        </button>
      </section>

      <section className="feedback-list" aria-labelledby="feedback-list-heading">
        <div className="admin-list-header">
          <div className="feedback-inbox-title">
            <span className="feedback-tool-label">INBOX</span>
            <h2 id="feedback-list-heading">Feedback inbox</h2>
            <p className="feedback-count" aria-live="polite">
              Showing {filteredFeedback.length} {filteredFeedback.length === 1 ? 'submission' : 'submissions'}
            </p>
          </div>
          <div className="search-box" role="search">
            <label className="visually-hidden" htmlFor="feedback-search">
              Search feedback
            </label>
            <span className="search-icon" aria-hidden="true">
              🔍
            </span>
            <input
              id="feedback-search"
              className="admin-search-input"
              type="search"
              placeholder="Search feedback..."
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setCurrentPage(1);
              }}
            />
          </div>
        </div>

        <div className="table-container">
          <table className="admin-table feedback-table">
            <caption className="visually-hidden">Feedback submissions</caption>
            <thead>
              <tr>
                <th scope="col">Feedback</th>
                <th scope="col">From</th>
                <th scope="col" className="text-center">
                  Submitted
                </th>
                <th scope="col" className="text-right">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {paginatedFeedback.map((item) => (
                <tr key={item.id}>
                  <td>
                    <span className="feedback-title">{item.title}</span>
                    <span className="feedback-preview">
                      {item.description || 'No description provided.'}
                    </span>
                  </td>
                  <td>
                    <span className="feedback-email">{item.email || 'Anonymous'}</span>
                  </td>
                  <td className="text-center feedback-date">{formatDate(item.timestamp)}</td>
                  <td className="text-right">
                    <button
                      type="button"
                      className="feedback-detail-button"
                      aria-label={`View details for ${item.title}`}
                      onClick={() => {
                        setReplySubject(`Re: ${item.title}`);
                        setReplyMessage('');
                        setReplyNotice(null);
                        setReplyError(null);
                        setSelectedFeedback(item);
                      }}
                    >
                      <span aria-hidden="true">View</span>
                    </button>
                  </td>
                </tr>
              ))}
              {paginatedFeedback.length === 0 && (
                <tr>
                  <td colSpan={4} className="empty-state">
                    {searchQuery
                      ? 'No feedback matches your search.'
                      : 'No feedback has been submitted yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {filteredFeedback.length > ITEMS_PER_PAGE && (
          <nav className="pagination" aria-label="Feedback pagination">
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((page) => page - 1)}
              className="pagination-button"
            >
              Previous
            </button>
            <span className="pagination-info">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((page) => page + 1)}
              className="pagination-button"
            >
              Next
            </button>
          </nav>
        )}
      </section>

      {selectedFeedback && (
        <dialog
          ref={detailDialogRef}
          className="feedback-detail-dialog"
          aria-labelledby="feedback-detail-title"
          onClose={() => setSelectedFeedback(null)}
        >
          <article>
            <header className="feedback-detail-header">
              <div>
                <p className="feedback-detail-eyebrow">Feedback submission</p>
                <h2 id="feedback-detail-title">{selectedFeedback.title}</h2>
              </div>
              <form method="dialog">
                <button
                  type="submit"
                  className="dialog-close-button"
                  aria-label="Close feedback details"
                >
                  ×
                </button>
              </form>
            </header>

            <dl className="feedback-detail-meta">
              <div>
                <dt>Submitted</dt>
                <dd>{formatDate(selectedFeedback.timestamp)}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{selectedFeedback.email || 'Not provided'}</dd>
              </div>
              <div>
                <dt>Sender</dt>
                <dd>
                  {selectedFeedback.userId === 'anonymous' ? 'Anonymous' : selectedFeedback.userId}
                </dd>
              </div>
            </dl>

            <section className="feedback-message" aria-labelledby="feedback-message-heading">
              <h3 id="feedback-message-heading">Message</h3>
              <p>{selectedFeedback.description || 'No description provided.'}</p>
            </section>

            <section className="feedback-reply" aria-labelledby="feedback-reply-heading">
              <h3 id="feedback-reply-heading">Reply by email</h3>
              {selectedFeedback.email ? (
                <>
                  <p className="feedback-reply-recipient">To: {selectedFeedback.email}</p>
                  <form onSubmit={handleSendReply}>
                    <label htmlFor="feedback-reply-subject">Subject</label>
                    <input
                      id="feedback-reply-subject"
                      value={replySubject}
                      onChange={(event) => setReplySubject(event.target.value)}
                      maxLength={200}
                      required
                    />
                    <label htmlFor="feedback-reply-message">Message</label>
                    <textarea
                      id="feedback-reply-message"
                      value={replyMessage}
                      onChange={(event) => setReplyMessage(event.target.value)}
                      rows={5}
                      maxLength={10000}
                      required
                    />
                    {replyNotice && <p className="feedback-reply-notice" role="status">{replyNotice}</p>}
                    {replyError && <p className="feedback-reply-error" role="alert">{replyError}</p>}
                    <button type="submit" className="primary-button" disabled={sendingReply || !replySubject.trim() || !replyMessage.trim()}>
                      {sendingReply ? 'Sending…' : 'Send email'}
                    </button>
                  </form>
                </>
              ) : (
                <p className="feedback-reply-unavailable">This feedback has no email address, so it cannot be replied to by email.</p>
              )}
            </section>

            <form method="dialog" className="feedback-detail-actions">
              <button type="submit" className="btn-secondary">
                Close
              </button>
            </form>
          </article>
        </dialog>
      )}
    </main>
  );
}
