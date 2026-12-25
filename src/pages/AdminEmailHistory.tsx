import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  adminService,
  EmailDeliveryStatus,
  EmailHistoryRecord,
} from '../services/adminService';
import { Page } from '../types';
import '../styles/AdminEmailHistory.css';
import { Alert, Button, Select } from '../components/ui';

interface AdminEmailHistoryProps {
  onNavigate: (page: Page) => void;
}

const PAGE_SIZE = 20;

const STATUS_LABELS: Record<EmailDeliveryStatus, string> = {
  accepted: 'Accepted by Resend',
  sent: 'Sent',
  delivered: 'Delivered',
  delivery_delayed: 'Delayed',
  bounced: 'Bounced',
  complained: 'Spam complaint',
  failed: 'Failed',
  suppressed: 'Suppressed',
};

const formatDate = (date?: Date) => {
  if (!date || Number.isNaN(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
};

export default function AdminEmailHistory({ onNavigate }: AdminEmailHistoryProps) {
  const { profile, profileStatus } = useAuth();
  const isAdmin = profileStatus === 'ready' && profile?.role === 'admin';
  const [records, setRecords] = useState<EmailHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);

  const loadHistory = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setRefreshing(true);
    setError(null);
    try {
      const history = await adminService.getAllEmailHistory();
      const statuses: Record<string, { status: EmailDeliveryStatus }> = {};
      for (let index = 0; index < history.length; index += 50) {
        const batch = history.slice(index, index + 50);
        Object.assign(statuses, await adminService.getEmailStatuses(batch.map((item) => item.resendId)));
      }
      setRecords(history.map((item) => ({
        ...item,
        status: statuses[item.resendId]?.status || item.status,
      })));
    } catch (err) {
      console.error('Error loading email history:', err);
      setError('Could not load email history. Check your admin permissions and Worker configuration.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return undefined;

    const timeoutId = window.setTimeout(() => {
      void loadHistory();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [isAdmin, loadHistory]);

  const filteredRecords = useMemo(() => {
    const query = search.trim().toLowerCase();
    return records.filter((record) => {
      const matchesSearch = !query || [
        record.recipient,
        record.subject,
        record.message,
        record.feedbackTitle,
        record.adminEmail,
      ].some((value) => value.toLowerCase().includes(query));
      return matchesSearch && (statusFilter === 'all' || record.status === statusFilter);
    });
  }, [records, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
  const visibleRecords = filteredRecords.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (profileStatus === 'loading') {
    return <div className="admin-container loading">Loading...</div>;
  }
  if (!isAdmin) {
    return (
      <div className="admin-container error-state">
        <h2>Access Denied</h2>
        <p>You do not have permission to view email history.</p>
        <Button variant="primary" size="sm" className="primary-button" onClick={() => onNavigate('admin-dashboard')}>Back to Admin</Button>
      </div>
    );
  }
  if (loading) return <div className="admin-container loading">Loading email history...</div>;

  return (
    <main className="admin-container email-history-page" id="content" tabIndex={-1}>
      <header className="admin-header">
        <Button type="button" variant="ghost" size="sm" className="back-button" onClick={() => onNavigate('admin-dashboard')}>← Back</Button>
        <h1>Email History</h1>
        <Button type="button" variant="secondary" size="sm" className="admin-feedback-link" onClick={() => void loadHistory(false)} disabled={refreshing}>
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </header>

      <section className="email-history-summary">
        <strong>{filteredRecords.length}</strong>
        <span>{filteredRecords.length === 1 ? 'email record' : 'email records'}</span>
        <p>Sent replies and admin test emails. Delivery status is updated from verified Resend webhooks.</p>
      </section>

      {error && <Alert variant="error" className="error-banner">{error}</Alert>}

      <section className="email-history-filters" aria-label="Email history filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Recipient, subject, feedback..."
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }}
          />
        </label>
        <label>
          Delivery status
          <Select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}>
            <option value="all">All statuses</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
        </label>
      </section>

      <section className="email-history-list" aria-label="Sent email records">
        {visibleRecords.length === 0 ? (
          <p className="empty-state">No email records match this filter.</p>
        ) : visibleRecords.map((record) => (
          <article className="email-history-card" key={record.id}>
            <div className="email-history-card-header">
              <div>
                <h2>{record.subject || '(No subject)'}</h2>
                <p>{record.mode === 'test' ? 'Admin test email' : record.feedbackTitle}</p>
              </div>
              <span className={`email-status email-status-${record.status}`}>{STATUS_LABELS[record.status]}</span>
            </div>
            <dl>
              <div><dt>To</dt><dd>{record.recipient}</dd></div>
              <div><dt>Sent</dt><dd>{formatDate(record.sentAt)}</dd></div>
              <div><dt>Sent by</dt><dd>{record.adminEmail || record.adminUid}</dd></div>
              <div><dt>Resend ID</dt><dd>{record.resendId}</dd></div>
            </dl>
            <details>
              <summary>View message</summary>
              <p className="email-history-message">{record.message}</p>
            </details>
          </article>
        ))}
      </section>

      {totalPages > 1 && (
        <nav className="pagination" aria-label="Email history pagination">
          <Button variant="secondary" size="sm" className="pagination-button" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
          <span className="pagination-info">Page {page} of {totalPages}</span>
          <Button variant="secondary" size="sm" className="pagination-button" disabled={page === totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
        </nav>
      )}
    </main>
  );
}
