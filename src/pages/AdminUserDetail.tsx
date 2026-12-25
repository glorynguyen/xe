import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { adminService, UserDetail } from '../services/adminService';
import { MaintenanceRecord, Page, Vehicle } from '../types';
import '../styles/AdminUserDetail.css';
import { Alert, Button, Modal } from '../components/ui';
import { useFormatDistance } from '../hooks/useFormatDistance';

interface AdminUserDetailProps {
  userId: string;
  onNavigate: (page: Page) => void;
}

type PendingDelete =
  | { type: 'record'; id: string; label: string }
  | { type: 'vehicle'; id: string; label: string }
  | null;

const formatDate = (date?: Date) => {
  if (!date || Number.isNaN(date.getTime()) || date.getTime() === 0) return '—';
  return date.toISOString().split('T')[0];
};

export default function AdminUserDetail({ userId, onNavigate }: AdminUserDetailProps) {
  const { profile, profileStatus } = useAuth();
  const isAdmin = profileStatus === 'ready' && profile?.role === 'admin';
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null);
  const [deleting, setDeleting] = useState(false);
  const { formatDistance } = useFormatDistance();

  useEffect(() => {
    async function load() {
      if (!isAdmin) return;
      try {
        const result = await adminService.getUserDetail(userId);
        setDetail(result);
      } catch (err) {
        console.error('Error loading user detail:', err);
        setError('Failed to load this user. They may not exist or you lack permission.');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [isAdmin, userId]);

  const reminderTypeMap = useMemo(() => {
    const map = new Map<string, { name: string; icon?: string }>();
    detail?.reminderTypes.forEach((type) => {
      map.set(type.id, { name: type.name, icon: type.icon });
    });
    return map;
  }, [detail]);

  const recordsByVehicle = useMemo(() => {
    const map = new Map<string, MaintenanceRecord[]>();
    detail?.records.forEach((record) => {
      const list = map.get(record.vehicleId) ?? [];
      list.push(record);
      map.set(record.vehicleId, list);
    });
    return map;
  }, [detail]);

  const confirmDelete = async () => {
    if (!pendingDelete || !detail) return;
    setDeleting(true);
    try {
      if (pendingDelete.type === 'record') {
        await adminService.deleteMaintenanceRecord(pendingDelete.id);
        setDetail({
          ...detail,
          records: detail.records.filter((r) => r.id !== pendingDelete.id),
        });
      } else {
        await adminService.deleteVehicle(pendingDelete.id);
        setDetail({
          ...detail,
          vehicles: detail.vehicles.filter((v) => v.id !== pendingDelete.id),
          records: detail.records.filter((r) => r.vehicleId !== pendingDelete.id),
        });
      }
      setPendingDelete(null);
    } catch (err) {
      console.error('Delete failed:', err);
      setError('Failed to delete. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  if (profileStatus === 'loading') {
    return <div className="admin-container admin-user-detail-page loading">Loading...</div>;
  }

  if (profileStatus === 'error') {
    return (
      <div className="admin-container admin-user-detail-page error-state">
        <h2>Couldn&apos;t load your profile</h2>
        <p>Check your connection and reload the page to try again.</p>
        <Button variant="primary" onClick={() => onNavigate('dashboard')}>
          Back to Dashboard
        </Button>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="admin-container admin-user-detail-page error-state">
        <h2>Access Denied</h2>
        <p>You do not have permission to view this page.</p>
        <Button variant="primary" onClick={() => onNavigate('dashboard')}>
          Back to Dashboard
        </Button>
      </div>
    );
  }

  if (loading) {
    return <div className="admin-container admin-user-detail-page loading">Loading...</div>;
  }

  const renderVehicleSection = (vehicle: Vehicle) => {
    const records = recordsByVehicle.get(vehicle.id) ?? [];
    return (
      <section className="user-vehicle-card" key={vehicle.id}>
        <div className="user-vehicle-header">
          <div>
            <h3>{vehicle.nickname}</h3>
            <p className="user-vehicle-sub">
              {[vehicle.model, vehicle.year].filter(Boolean).join(' · ') || 'No model info'}
              {vehicle.currentOdometer !== undefined &&
                ` · ${formatDistance(vehicle.currentOdometer)}`}
            </p>
          </div>
          <Button
            variant="danger"
            size="sm"
            className="delete-button"
            onClick={() =>
              setPendingDelete({ type: 'vehicle', id: vehicle.id, label: vehicle.nickname })
            }
          >
            Delete vehicle
          </Button>
        </div>

        {records.length === 0 ? (
          <p className="empty-state">No maintenance records.</p>
        ) : (
          <ul className="user-record-list">
            {records.map((record) => {
              const type = reminderTypeMap.get(record.reminderTypeId);
              return (
                <li className="user-record-row" key={record.id}>
                  <div className="user-record-main">
                    <span className="user-record-type">
                      {type?.icon ? `${type.icon} ` : ''}
                      {type?.name || record.reminderTypeId}
                    </span>
                    <span className="user-record-meta">
                      {formatDate(record.date)} · {formatDistance(record.odometer)}
                      {record.cost !== undefined &&
                        ` · ${record.cost} ${record.currency || ''}`.trimEnd()}
                    </span>
                    {record.serviceProviderName && (
                      <span className="user-record-provider">{record.serviceProviderName}</span>
                    )}
                  </div>
                  <Button
                    variant="danger"
                    size="sm"
                    className="delete-button small"
                    aria-label={`Delete record ${type?.name || record.reminderTypeId}`}
                    onClick={() =>
                      setPendingDelete({
                        type: 'record',
                        id: record.id,
                        label: `${type?.name || 'record'} (${formatDate(record.date)})`,
                      })
                    }
                  >
                    Delete
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  };

  return (
    <div className="admin-container admin-user-detail-page">
      <header className="admin-header">
        <Button variant="ghost" size="sm" className="back-button" onClick={() => onNavigate('admin-dashboard')}>
          ← Back
        </Button>
        <h1>User Detail</h1>
      </header>

      {error && <Alert variant="error" className="error-banner">{error}</Alert>}

      {detail && (
        <>
          <section className="user-profile-card">
            <img
              src={detail.user.photoURL || '/default-avatar.png'}
              alt=""
              className="user-avatar large"
            />
            <div className="user-profile-info">
              <h2>{detail.user.displayName || 'Anonymous'}</h2>
              <span className="user-email">{detail.user.email}</span>
              <div className="user-profile-badges">
                <span className={`role-badge ${detail.user.role}`}>
                  {detail.user.role || 'user'}
                </span>
                <span className="meta-chip">Joined {formatDate(detail.user.createdAt)}</span>
                <span className="meta-chip">
                  Last active {formatDate(detail.user.lastActiveAt)}
                </span>
                {detail.user.currency && <span className="meta-chip">{detail.user.currency}</span>}
              </div>
            </div>
          </section>

          <section className="user-section">
            <h2>Vehicles ({detail.vehicles.length})</h2>
            {detail.vehicles.length === 0 ? (
              <p className="empty-state">This user has no vehicles.</p>
            ) : (
              detail.vehicles.map(renderVehicleSection)
            )}
          </section>
        </>
      )}

      <Modal
        isOpen={Boolean(pendingDelete)}
        onClose={() => {
          if (!deleting) setPendingDelete(null);
        }}
        title={pendingDelete ? `Delete ${pendingDelete.type}?` : ''}
        size="sm"
        className="admin-user-detail-delete-modal"
        closeOnBackdrop={!deleting}
        closeOnEscape={!deleting}
        closeDisabled={deleting}
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              className="secondary-button"
              onClick={() => setPendingDelete(null)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              className="delete-button"
              onClick={confirmDelete}
              disabled={deleting}
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          </>
        }
      >
        {pendingDelete && (
          <p>
            You are about to delete <strong>{pendingDelete.label}</strong>
            {pendingDelete.type === 'vehicle' && ' and all of its maintenance records'}. This
            cannot be undone.
          </p>
        )}
      </Modal>
    </div>
  );
}
