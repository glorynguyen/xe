import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { adminService } from '../services/adminService';
import { User, Page } from '../types';
import '../styles/AdminDashboard.css';
import { useLanguage } from '../contexts/LanguageProvider';
import { Alert, Button } from '../components/ui';

interface AdminDashboardProps {
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
    userId?: string,
  ) => void;
}

export default function AdminDashboard({ onNavigate }: AdminDashboardProps) {
  const { profile, profileStatus } = useAuth();
  const { t } = useLanguage();
  const isAdmin = profileStatus === 'ready' && profile?.role === 'admin';
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [sortField, setSortField] = useState<
    'lastActiveAt' | 'createdAt' | 'vehicleCount' | 'maintenanceRecordCount'
  >('lastActiveAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const itemsPerPage = 10;

  useEffect(() => {
    async function loadData() {
      if (!isAdmin) return;

      try {
        const allUsers = await adminService.getAllUsers();
        setUsers(allUsers);
      } catch (err) {
        console.error('Error loading admin data:', err);
        setError(t('adminLoadUsersFailed'));
      } finally {
        setLoading(false);
      }
    }

    loadData();
  }, [isAdmin]);

  const metrics = useMemo(() => adminService.getGrowthMetrics(users), [users]);

  const handleSort = (
    field: 'lastActiveAt' | 'createdAt' | 'vehicleCount' | 'maintenanceRecordCount',
  ) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  const filteredUsers = useMemo(() => {
    const filtered = users.filter((u) => {
      const searchLower = searchQuery.toLowerCase();
      return (
        (u.displayName || '').toLowerCase().includes(searchLower) ||
        (u.email || '').toLowerCase().includes(searchLower)
      );
    });

    return [...filtered].sort((a, b) => {
      let valA: number;
      let valB: number;

      if (sortField === 'vehicleCount' || sortField === 'maintenanceRecordCount') {
        valA = a[sortField] || 0;
        valB = b[sortField] || 0;
      } else {
        valA = a[sortField]?.getTime() || 0;
        valB = b[sortField]?.getTime() || 0;
      }

      return sortOrder === 'asc' ? valA - valB : valB - valA;
    });
  }, [users, searchQuery, sortField, sortOrder]);

  const totalPages = Math.ceil(filteredUsers.length / itemsPerPage);

  const paginatedUsers = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredUsers.slice(start, start + itemsPerPage);
  }, [filteredUsers, currentPage]);

  if (profileStatus === 'loading') {
    return <div className="admin-container loading">{t('adminLoading')}</div>;
  }

  if (profileStatus === 'error') {
    return (
      <div className="admin-container error-state admin-dashboard-error-state">
        <h2>{t('adminProfileLoadError')}</h2>
        <p>{t('adminProfileLoadHint')}</p>
        <Button variant="primary" className="primary-button" onClick={() => onNavigate('dashboard')}>
          {t('backToDashboard')}
        </Button>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="admin-container error-state admin-dashboard-error-state">
        <h2>{t('adminAccessDenied')}</h2>
        <p>{t('adminAccessDenied')}</p>
        <Button variant="primary" className="primary-button" onClick={() => onNavigate('dashboard')}>
          {t('backToDashboard')}
        </Button>
      </div>
    );
  }

  if (loading) {
    return <div className="admin-container loading">{t('adminLoading')}</div>;
  }

  const formatToYYYYMMDD = (date: Date) => {
    const d = new Date(date);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const renderSortIcon = (
    field: 'lastActiveAt' | 'createdAt' | 'vehicleCount' | 'maintenanceRecordCount',
  ) => {
    if (sortField !== field) return <span className="sort-icon"></span>;
    return <span className="sort-icon">{sortOrder === 'asc' ? '↑' : '↓'}</span>;
  };

  return (
    <div className="admin-container">
      <header className="admin-header">
        <Button variant="ghost" size="sm" className="back-button" onClick={() => onNavigate('dashboard')}>
          ← Back
        </Button>
        <h1>{t('adminUserManagement')}</h1>
        <div>
          <Button type="button" variant="secondary" size="sm" className="admin-feedback-link" onClick={() => onNavigate('admin-feedback')}>
            {t('adminViewFeedback')}
          </Button>
          <Button type="button" variant="secondary" size="sm" className="admin-feedback-link" onClick={() => onNavigate('admin-email-history')}>Email History</Button>
          <Button type="button" variant="secondary" size="sm" className="admin-feedback-link" onClick={() => onNavigate('admin-error-reports')}>
            {t('adminErrorReports')}
          </Button>
        </div>
      </header>

      {error && <Alert variant="error" className="error-banner">{error}</Alert>}

      <section className="admin-metrics">
        <div className="metric-card">
          <span className="metric-label">{t('adminTotalUsers')}</span>
          <span className="metric-value">{metrics.totalUsers}</span>
        </div>
        <div className="metric-card highlight">
          <span className="metric-label">{t('adminActiveUsers30d')}</span>
          <span className="metric-value">{metrics.activeUsers30d}</span>
        </div>
      </section>

      <section className="admin-user-list">
        <div className="admin-list-header">
          <h2>{t('adminUserList')}</h2>
          <div className="search-box">
            <span className="search-icon">🔍</span>
            <input
              type="text"
              placeholder={t('adminSearchUsers')}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="admin-search-input"
            />
          </div>
        </div>

        <div className="table-container">
          <table className="admin-table">
            <thead>
              <tr>
                <th>{t('adminUser')}</th>
                <th className="text-center">{t('adminRole')}</th>
                <th
                  className="sortable-header text-center"
                  aria-sort={sortField === 'vehicleCount' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <Button type="button" variant="ghost" size="sm" className="admin-sort-button" onClick={() => handleSort('vehicleCount')}>
                    {t('adminVehicles')} {renderSortIcon('vehicleCount')}
                  </Button>
                </th>
                <th
                  className="sortable-header text-center"
                  aria-sort={sortField === 'maintenanceRecordCount' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <Button type="button" variant="ghost" size="sm" className="admin-sort-button" onClick={() => handleSort('maintenanceRecordCount')}>
                    {t('adminRecords')} {renderSortIcon('maintenanceRecordCount')}
                  </Button>
                </th>
                <th
                  className="sortable-header text-center"
                  aria-sort={sortField === 'lastActiveAt' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <Button type="button" variant="ghost" size="sm" className="admin-sort-button" onClick={() => handleSort('lastActiveAt')}>
                    {t('adminLastActive')} {renderSortIcon('lastActiveAt')}
                  </Button>
                </th>
                <th
                  className="sortable-header text-center"
                  aria-sort={sortField === 'createdAt' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <Button type="button" variant="ghost" size="sm" className="admin-sort-button" onClick={() => handleSort('createdAt')}>
                    {t('adminJoined')} {renderSortIcon('createdAt')}
                  </Button>
                </th>
              </tr>
            </thead>
            <tbody>
              {paginatedUsers.map((u) => (
                <tr
                  key={u.uid}
                  className="clickable-row"
                  onClick={() =>
                    onNavigate('admin-user-detail', undefined, undefined, undefined, u.uid)
                  }
                >
                  <td className="user-cell">
                    <img src={u.photoURL || '/default-avatar.png'} alt="" className="user-avatar" />
                    <div className="user-info">
                      <span className="user-name">{u.displayName || t('adminAnonymous')}</span>
                      <span className="user-email">{u.email}</span>
                    </div>
                  </td>
                  <td className="text-center">
                    <span className={`role-badge ${u.role}`}>{u.role || 'user'}</span>
                  </td>
                  <td className="text-center">
                    <span className="vehicle-count-badge">{u.vehicleCount || 0}</span>
                  </td>
                  <td className="text-center">
                    <span className="vehicle-count-badge">{u.maintenanceRecordCount || 0}</span>
                  </td>
                  <td className="text-center">
                    {u.lastActiveAt ? formatToYYYYMMDD(u.lastActiveAt) : t('adminNever')}
                  </td>
                  <td className="text-center">
                    {u.createdAt ? formatToYYYYMMDD(u.createdAt) : '-'}
                  </td>
                </tr>
              ))}
              {paginatedUsers.length === 0 && (
                <tr>
                  <td colSpan={6} className="empty-state">
                    {t('adminNoUsers')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="pagination">
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((prev) => prev - 1)}
              className="pagination-button"
            >
              {t('adminPrevious')}
            </Button>
            <span className="pagination-info">
              {t('adminPageOf').replace('{page}', String(currentPage)).replace('{total}', String(totalPages))}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((prev) => prev + 1)}
              className="pagination-button"
            >
              {t('adminNext')}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
