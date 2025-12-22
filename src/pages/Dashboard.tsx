import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { calculateNextMaintenance, isMaintenanceDue, formatDateShort, getDaysUntilDue } from '../services/maintenance';
import FeedbackModal from '../components/FeedbackModal';
import SettingsMenu from '../components/SettingsMenu';
import BottomNav from '../components/BottomNav';
import DashboardStats from '../components/DashboardStats';
import '../styles/Dashboard.css';

interface DashboardProps {
  onNavigate: (page: 'dashboard' | 'vehicle-detail' | 'add-vehicle' | 'add-oil-change' | 'vehicle-settings' | 'notification-settings' | 'data-export' | 'manage-reminder-types', vehicleId?: string) => void;
}

export default function Dashboard({ onNavigate }: DashboardProps) {
  const { user, signOut, signInWithGoogle } = useAuth();
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { reminderTypes, loading: typesLoading } = useReminderTypes();
  const [signingIn, setSigningIn] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch (error) {
      console.error('Error signing out:', error);
    }
  };

  const handleSignIn = async () => {
    try {
      setSigningIn(true);
      await signInWithGoogle();
    } catch (error) {
      console.error('Error signing in:', error);
      alert('Failed to sign in. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  const getVehicleReminders = (vehicleId: string) => {
    const vehicle = vehicles.find(v => v.id.toString() === vehicleId.toString());
    if (!vehicle) return [];

    const vehicleRecords = maintenanceRecords.filter(r => r.vehicleId.toString() === vehicleId.toString());

    // Calculate reminder for each type
    const reminders = reminderTypes.map(type => {
      // Find last record for this type
      const lastRecord = vehicleRecords
        .filter(r => r.reminderTypeId === type.id)
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];

      if (!lastRecord) return null;

      return calculateNextMaintenance(lastRecord, vehicle, type);
    }).filter(Boolean); // Remove nulls

    return reminders;
  };

  const loading = vehiclesLoading || recordsLoading || typesLoading;

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <div className="header-content">
          <h1>🛢️ Maintenance Tracker</h1>
          <div className="user-info">
            {user ? (
              <>
                {user.photoURL && (
                  <img src={user.photoURL} alt={user.displayName || 'User'} className="user-avatar" />
                )}
                <span>{user.displayName || user.email}</span>
              </>
            ) : (
              <div className="guest-info">
                <span className="guest-badge">📱 Local Mode</span>
                <button
                  onClick={handleSignIn}
                  className="btn-primary btn-small"
                  disabled={signingIn}
                >
                  {signingIn ? 'Signing in...' : 'Sign In for Cloud Sync'}
                </button>
              </div>
            )}
            <SettingsMenu
              onNavigate={onNavigate}
              onFeedback={() => setShowFeedbackModal(true)}
              onSignOut={handleSignOut}
            />
          </div>
        </div>
      </header>

      <main className="dashboard-content">
        {!user && (
          <div className="sync-banner">
            <div className="banner-content">
              <span className="banner-icon">☁️</span>
              <div className="banner-text">
                <strong>Want to sync across devices?</strong>
                <p>Sign in with Google to enable cloud sync and push notifications - completely free!</p>
              </div>
              <button
                className="btn-primary"
                onClick={handleSignIn}
                disabled={signingIn}
              >
                {signingIn ? 'Signing in...' : 'Sign In Free'}
              </button>
            </div>
          </div>
        )}

        <DashboardStats
          vehicles={vehicles}
          maintenanceRecords={maintenanceRecords}
          reminderTypes={reminderTypes}
          loading={loading}
        />

        <div className="dashboard-actions">
          <button
            className="btn-primary"
            onClick={() => onNavigate('add-vehicle')}
          >
            + Add Vehicle
          </button>
        </div>

        {loading ? (
          <div className="loading-state">
            <div className="spinner"></div>
            <p>Loading vehicles...</p>
          </div>
        ) : vehicles.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">🚗</div>
            <h2>No vehicles yet</h2>
            <p>Add your first vehicle to start tracking maintenance</p>
            <button
              className="btn-primary"
              onClick={() => onNavigate('add-vehicle')}
            >
              Add Vehicle
            </button>
          </div>
        ) : (
          <div className="vehicles-grid">
            {vehicles.map((vehicle) => {
              const reminders = getVehicleReminders(vehicle.id);
              // Check if any reminder is due (for card styling)
              const anyDue = reminders.some(r => r && isMaintenanceDue(r));

              return (
                <div
                  key={vehicle.id}
                  className={`vehicle-card ${anyDue ? 'due' : ''}`}
                  onClick={() => onNavigate('vehicle-detail', vehicle.id)}
                >
                  <div className="vehicle-header">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start' }}>
                      <div>
                        <h3>{vehicle.nickname}</h3>
                        {vehicle.model && <p className="vehicle-model">{vehicle.model}</p>}
                        {vehicle.year && <p className="vehicle-year">{vehicle.year}</p>}
                      </div>
                      <button
                        className="settings-btn-small"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate('vehicle-settings', vehicle.id);
                        }}
                        title="Settings"
                      >
                        ⚙️
                      </button>
                    </div>
                  </div>

                  <div className="vehicle-reminders-list">
                    {reminders.length > 0 ? (
                      reminders.map((reminder) => {
                        if (!reminder) return null;
                        const isDue = isMaintenanceDue(reminder);
                        const daysUntil = getDaysUntilDue(reminder.nextChangeDate);
                        const reminderType = reminderTypes.find(t => t.id === reminder.reminderTypeId);

                        return (
                          <div key={reminder.reminderTypeId} className={`reminder-item ${isDue ? 'due' : ''}`}>
                            <div className="reminder-icon">{reminderType?.icon || '🔧'}</div>
                            <div className="reminder-details">
                              <span className="reminder-name">{reminder.reminderTypeName}</span>
                              {isDue ? (
                                <span className="reminder-status overdue">
                                  {daysUntil < 0 ? `Overdue by ${Math.abs(daysUntil)} days` : 'Due soon'}
                                </span>
                              ) : (
                                <span className="reminder-status">
                                  Next: {formatDateShort(reminder.nextChangeDate)}
                                </span>
                              )}
                              {reminder.estimatedDaysBasedOnDriving && (
                                <p className="prediction">
                                  Estimated: {reminder.estimatedDaysBasedOnDriving} days (based on driving)
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="no-history">
                        <p>No maintenance history</p>
                        <button
                          className="btn-small"
                          onClick={(e) => {
                            e.stopPropagation();
                            onNavigate('add-oil-change', vehicle.id);
                          }}
                        >
                          Add First Record
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <BottomNav
        currentPage="dashboard"
        onNavigate={onNavigate}
        onFeedback={() => setShowFeedbackModal(true)}
        onSignOut={handleSignOut}
      />

      {showFeedbackModal && (
        <FeedbackModal onClose={() => setShowFeedbackModal(false)} />
      )}
    </div>
  );
}