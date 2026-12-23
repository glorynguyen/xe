import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { adminService, ErrorReportRecord } from '../services/adminService';
import { Page } from '../types';

interface AdminErrorReportsProps {
  onNavigate: (page: Page) => void;
}

const formatDate = (date?: Date) =>
  date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Date unavailable';

export default function AdminErrorReports({ onNavigate }: AdminErrorReportsProps) {
  const { profile, profileStatus } = useAuth();
  const isAdmin = profileStatus === 'ready' && profile?.role === 'admin';
  const [reports, setReports] = useState<ErrorReportRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    adminService.getAllErrorReports()
      .then((items) => { if (active) setReports(items); })
      .catch(() => { if (active) setError('Không thể tải báo cáo lỗi. Hãy kiểm tra quyền admin và kết nối.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isAdmin]);

  if (profileStatus === 'loading') return <div className="admin-container loading">Loading...</div>;
  if (!isAdmin) {
    return (
      <div className="admin-container error-state">
        <h2>Access Denied</h2>
        <p>Bạn không có quyền xem báo cáo lỗi.</p>
        <button className="primary-button" onClick={() => onNavigate('admin-dashboard')}>Quay lại</button>
      </div>
    );
  }

  return (
    <main className="admin-container" id="content">
      <header className="admin-header">
        <button className="back-button" onClick={() => onNavigate('admin-dashboard')}>← Back</button>
        <h1>Error reports</h1>
        <span>{reports.length} báo cáo</span>
      </header>
      {error && <div className="error-banner">{error}</div>}
      {loading ? <div className="admin-container loading">Đang tải báo cáo...</div> : (
        <section className="admin-user-list">
          {reports.length === 0 ? <p className="empty-state">Chưa có báo cáo lỗi nào.</p> : (
            <div className="table-container">
              <table className="admin-table">
                <thead><tr><th>Thời gian</th><th>Lỗi</th><th>Nguồn</th><th>Phiên bản / commit</th></tr></thead>
                <tbody>
                  {reports.map((report) => (
                    <tr key={report.id}>
                      <td>{formatDate(report.timestamp)}</td>
                      <td>
                        <strong>{report.name}</strong>
                        <div>{report.message}</div>
                        <details>
                          <summary>Chi tiết kỹ thuật</summary>
                          <p>Trang: {report.page || '-'}</p>
                          <p>Platform: {report.platform || '-'} · Language: {report.language || '-'}</p>
                          <p>Online: {report.online ? 'Yes' : 'No'}</p>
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
