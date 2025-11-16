// import { useAuth } from '../contexts/AuthContext';
import { useVehicles } from '../hooks/useVehicles';
import { useOilChanges } from '../hooks/useOilChanges';
import { calculateNextOilChange, isOilChangeDue, formatDateShort, getDaysUntilDue } from '../services/oil';
import '../styles/Dashboard.css';

interface DashboardProps {
  onNavigate: (page: 'dashboard' | 'vehicle-detail' | 'add-vehicle' | 'add-oil-change' | 'vehicle-settings' | 'notification-settings', vehicleId?: string) => void;
}

export default function Dashboard({ onNavigate }: DashboardProps) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  // const { user, signOut } = useAuth();
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { oilChanges, loading: oilChangesLoading } = useOilChanges();

  // const handleSignOut = async () => {
  //   try {
  //     await signOut();
  //   } catch (error) {
  //     console.error('Error signing out:', error);
  //   }
  // };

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
          {/* <div className="user-info">
            {user?.photoURL && (
              <img src={user.photoURL} alt={user.displayName || 'User'} className="user-avatar" />
            )}
            <span>{user?.displayName}</span>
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
          </div> */}
        </div>
      </header>

      <main className="dashboard-content">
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
      </main>
    </div>
  );
}