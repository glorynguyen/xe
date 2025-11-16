import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useVehicles } from '../hooks/useVehicles';
import { useOilChanges } from '../hooks/useOilChanges';
import { calculateNextOilChange, isOilChangeDue, formatDateShort, getDaysUntilDue } from '../services/oil';
import FeedbackModal from '../components/FeedbackModal';
import '../styles/Dashboard.css';

interface DashboardProps {
  onNavigate: (page: 'dashboard' | 'vehicle-detail' | 'add-vehicle' | 'add-oil-change' | 'vehicle-settings' | 'notification-settings', vehicleId?: string) => void;
}

export default function Dashboard({ onNavigate }: DashboardProps) {
  const { user, signOut, signInWithGoogle } = useAuth();
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { oilChanges, loading: oilChangesLoading } = useOilChanges();
  const [signingIn, setSigningIn] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);

  const handleSignOut = async () => {
    try {
      await signOut();
      // Will redirect to landing page via App.tsx
    } catch (error) {
      console.error('Error signing out:', error);
    }
  };

  const handleSignIn = async () => {
    try {
      setSigningIn(true);
      await signInWithGoogle();
      // User info will update automatically via AuthContext
    } catch (error) {
      console.error('Error signing in:', error);
      alert('Failed to sign in. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  const getVehicleReminder = (vehicleId: string) => {
    const vehicle = vehicles.find(v => v.id.toString() === vehicleId.toString());
    if (!vehicle) return null;

    const vehicleChanges = oilChanges.filter(change => change.vehicleId.toString() === vehicleId.toString());
    if (vehicleChanges.length === 0) return null;

    const lastChange = vehicleChanges[0];
    return calculateNextOilChange(lastChange, vehicle);
  };

  const loading = vehiclesLoading || oilChangesLoading;

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <div className="header-content">
          <h1>🛢️ Oil Change Reminder</h1>
          <div className="user-info">
            {user ? (
              <>
                {user.photoURL && (
                  <img src={user.photoURL} alt={user.displayName || 'User'} className="user-avatar" />
                )}
                <span>{user.displayName || user.email}</span>
                <button
                  className="btn-secondary"
                  onClick={() => setShowFeedbackModal(true)}
                >
                  Feedback
                </button>
                <button
                  onClick={() => onNavigate('notification-settings')}
                  className="btn-secondary"
                  title="Notification Settings"
                >
                  🔔
                </button>
                <button onClick={handleSignOut} className="btn-secondary">
                  Sign Out
                </button>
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
            <p>Add your first vehicle to start tracking oil changes</p>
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
              const reminder = getVehicleReminder(vehicle.id);
              const isDue = reminder ? isOilChangeDue(reminder) : false;
              const daysUntil = reminder ? getDaysUntilDue(reminder.nextChangeDate) : null;

              return (
                <div
                  key={vehicle.id}
                  className={`vehicle-card ${isDue ? 'due' : ''}`}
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
                    <div className="interval-info">
                      <small>
                        Oil change: Every {vehicle.oilChangeIntervalKm || 5000} km or{' '}
                        {vehicle.oilChangeIntervalDays || 180} days
                      </small>
                    </div>
                  </div>

                  {reminder ? (
                    <div className="vehicle-reminder">
                      {isDue ? (
                        <div className="alert alert-danger">
                          <strong>⚠️ Oil change due!</strong>
                          {daysUntil !== null && daysUntil < 0 && (
                            <p>Overdue by {Math.abs(daysUntil)} days</p>
                          )}
                        </div>
                      ) : daysUntil !== null && daysUntil <= 14 ? (
                        <div className="alert alert-warning">
                          <strong>⏰ Coming soon</strong>
                          <p>Due in {daysUntil} days</p>
                        </div>
                      ) : (
                        <div className="next-change">
                          <p>Next change: {formatDateShort(reminder.nextChangeDate)}</p>
                          <p className="odometer-info">
                            or at {reminder.nextChangeOdometer.toLocaleString()} km
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="no-history">
                      <p>No oil change history</p>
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
              );
            })}
          </div>
        )}
        {showFeedbackModal && (
          <FeedbackModal onClose={() => setShowFeedbackModal(false)} />
        )}
      </main>
    </div>
  );
}