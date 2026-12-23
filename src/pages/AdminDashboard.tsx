import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { adminService } from '../services/adminService';
import { User, Page } from '../types';
import '../styles/AdminDashboard.css';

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
        setError('Failed to load user data. You may not have permission.');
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
    return <div className="admin-container loading">Loading...</div>;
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
        <button className="back-button" onClick={() => onNavigate('dashboard')}>
          ← Back
        </button>
        <h1>User Management</h1>
        <div>
          <button type="button" className="admin-feedback-link" onClick={() => onNavigate('admin-feedback')}>
            View feedback
          </button>
          <button type="button" className="admin-feedback-link" onClick={() => onNavigate('admin-error-reports')}>
            Error reports
          </button>
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <section className="admin-metrics">
        <div className="metric-card">
          <span className="metric-label">Total Users</span>
          <span className="metric-value">{metrics.totalUsers}</span>
        </div>
        <div className="metric-card highlight">
          <span className="metric-label">Active Users (30d)</span>
          <span className="metric-value">{metrics.activeUsers30d}</span>
        </div>
      </section>

      <section className="admin-user-list">
        <div className="admin-list-header">
          <h2>User List</h2>
          <div className="search-box">
            <span className="search-icon">🔍</span>
            <input
              type="text"
              placeholder="Search by name or email..."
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
                <th>User</th>
                <th className="text-center">Role</th>
                <th
                  className="sortable-header text-center"
                  onClick={() => handleSort('vehicleCount')}
                >
                  Vehicles {renderSortIcon('vehicleCount')}
                </th>
                <th
                  className="sortable-header text-center"
                  onClick={() => handleSort('maintenanceRecordCount')}
                >
                  Records {renderSortIcon('maintenanceRecordCount')}
                </th>
                <th
                  className="sortable-header text-center"
                  onClick={() => handleSort('lastActiveAt')}
                >
                  Last Active {renderSortIcon('lastActiveAt')}
                </th>
                <th className="sortable-header text-center" onClick={() => handleSort('createdAt')}>
                  Joined {renderSortIcon('createdAt')}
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
                      <span className="user-name">{u.displayName || 'Anonymous'}</span>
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
                    {u.lastActiveAt ? formatToYYYYMMDD(u.lastActiveAt) : 'Never'}
                  </td>
                  <td className="text-center">
                    {u.createdAt ? formatToYYYYMMDD(u.createdAt) : '-'}
                  </td>
                </tr>
              ))}
              {paginatedUsers.length === 0 && (
                <tr>
                  <td colSpan={6} className="empty-state">
                    No users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="pagination">
            <button
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((prev) => prev - 1)}
              className="pagination-button"
            >
              Previous
            </button>
            <span className="pagination-info">
              Page {currentPage} of {totalPages}
            </span>
            <button
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((prev) => prev + 1)}
              className="pagination-button"
            >
              Next
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
