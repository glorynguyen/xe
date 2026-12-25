import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { adminService, ErrorReportRecord } from '../services/adminService';
import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import { Alert, Button } from '../components/ui';
import '../styles/AdminDashboard.css';
import '../styles/AdminErrorReports.css';

interface AdminErrorReportsProps {
  onNavigate: (page: Page) => void;
}

const formatDate = (date: Date | undefined, locale: string, t: ReturnType<typeof useLanguage>['t']) =>
  date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : t('adminDateUnavailable');

export default function AdminErrorReports({ onNavigate }: AdminErrorReportsProps) {
  const { profile, profileStatus } = useAuth();
  const { t, locale } = useLanguage();
  const isAdmin = profileStatus === 'ready' && profile?.role === 'admin';
  const [reports, setReports] = useState<ErrorReportRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    adminService.getAllErrorReports()
      .then((items) => { if (active) setReports(items); })
      .catch(() => { if (active) setError(t('adminLoadReportsFailed')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isAdmin]);

  if (profileStatus === 'loading') return <div className="admin-container loading">{t('adminLoading')}</div>;
  if (!isAdmin) {
    return (
      <div className="admin-container error-state">
        <h2>{t('adminAccessDenied')}</h2>
        <p>{t('adminAccessDenied')}</p>
        <Button variant="primary" size="sm" className="primary-button" onClick={() => onNavigate('admin-dashboard')}>
          {t('adminBack')}
        </Button>
      </div>
    );
  }

  return (
    <main className="admin-container admin-error-reports-page" id="content">
      <header className="admin-header">
        <Button variant="ghost" size="sm" className="back-button" onClick={() => onNavigate('admin-dashboard')}>
          ← {t('adminBack')}
        </Button>
        <h1>{t('adminErrorReports')}</h1>
        <span>{t('adminReportsCount').replace('{count}', String(reports.length))}</span>
      </header>
      {error && <Alert variant="error" className="error-banner">{error}</Alert>}
      {loading ? <div className="admin-container loading">{t('adminLoadingReports')}</div> : (
        <section className="admin-user-list">
          {reports.length === 0 ? <p className="empty-state">{t('adminNoErrorReports')}</p> : (
            <div className="table-container">
              <table className="admin-table">
                <caption className="visually-hidden">{t('adminErrorReports')}</caption>
                <thead><tr><th scope="col">{t('adminTime')}</th><th scope="col">{t('adminError')}</th><th scope="col">{t('adminSource')}</th><th scope="col">{t('adminVersionCommit')}</th></tr></thead>
                <tbody>
                  {reports.map((report) => (
                    <tr key={report.id}>
                      <td>{formatDate(report.timestamp, locale, t)}</td>
                      <td>
                        <strong>{report.name}</strong>
                        <div>{report.message}</div>
                        <details>
                          <summary>{t('adminTechnicalDetails')}</summary>
                          <p>{t('adminPage')}: {report.page || '-'}</p>
                          <p>{t('adminPlatform')}: {report.platform || '-'} · {t('adminLanguage')}: {report.language || '-'}</p>
                          <p>{t('adminOnline')}: {report.online ? t('adminYes') : t('adminNo')}</p>
                          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '100%' }}>{report.stack}</pre>
                          {report.componentStack && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '100%' }}>{report.componentStack}</pre>}
                        </details>
                      </td>
                      <td>{report.source}</td>
                      <td>{report.appVersion} / {report.commit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
