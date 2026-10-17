import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { hapticLight } from '../utils/haptics';
import { Page } from '../types';
import '../styles/BottomNav.css';

interface BottomNavProps {
  currentPage: Page;
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
  onFeedback: () => void;
  onSignOut: () => void;
}

export default function BottomNav({
  currentPage,
  onNavigate,
  onFeedback,
  onSignOut,
}: BottomNavProps) {
  const { user } = useAuth();
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  // Determine if we're on the dashboard or a related page
  const isOnDashboard = currentPage === 'dashboard';
  const isOnAddPage = currentPage === 'add-vehicle' || currentPage === 'add-oil-change';
  const isOnMorePage = [
    'admin-dashboard',
    'admin-feedback',
    'calendar',
    'inspection-checklist',
    'notification-settings',
    'data-export',
    'manage-reminder-types',
    'maintenance-templates',
    'warranty-center',
    'service-providers',
    'fuel-tracker',
    'parts-inventory',
    'vehicle-documents',
  ].includes(currentPage);

  const handleNavClick = (page: Page) => {
    hapticLight();
    onNavigate(page);
    setShowMoreMenu(false);
  };

  return (
    <>
      {/* Backdrop for more menu */}
      {showMoreMenu && (
        <div className="more-menu-backdrop" onClick={() => setShowMoreMenu(false)} />
      )}

      {/* More Menu */}
      {showMoreMenu && (
        <div className="more-menu">
          <div className="more-menu-header">
            <h3>More Options</h3>
            <button
              className="close-more-menu"
              onClick={() => setShowMoreMenu(false)}
              aria-label="Close menu"
            >
              ×
            </button>
          </div>

          <div className="more-menu-items">
            {user?.role === 'admin' && (
              <button
                className="more-menu-item"
                onClick={() => {
                  handleNavClick('admin-dashboard');
                }}
              >
                <span className="more-menu-icon">🛡️</span>
                <span>Admin Dashboard</span>
              </button>
            )}

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('calendar');
              }}
              data-testid="nav-calendar-btn"
            >
              <span className="more-menu-icon">📅</span>
              <span>Schedule Calendar</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('inspection-checklist');
              }}
              data-testid="nav-checklist-btn"
            >
              <span className="more-menu-icon">📋</span>
              <span>Pre-Trip Inspection</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('maintenance-templates');
              }}
              data-testid="nav-templates-btn"
            >
              <span className="more-menu-icon">🧰</span>
              <span>Maintenance Templates</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('warranty-center');
              }}
              data-testid="nav-warranty-btn"
            >
              <span className="more-menu-icon">🧾</span>
              <span>Warranty Center</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('service-providers');
              }}
              data-testid="nav-providers-btn"
            >
              <span className="more-menu-icon">🏪</span>
              <span>Service Providers</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('fuel-tracker');
              }}
              data-testid="nav-fuel-btn"
            >
              <span className="more-menu-icon">⛽</span>
              <span>Fuel Tracker</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('parts-inventory');
              }}
              data-testid="nav-parts-btn"
            >
              <span className="more-menu-icon">🧩</span>
              <span>Parts Inventory</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('vehicle-documents');
              }}
              data-testid="nav-documents-btn"
            >
              <span className="more-menu-icon">📁</span>
              <span>Vehicle Documents</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('notification-settings');
              }}
              data-testid="nav-notifications-btn"
            >
              <span className="more-menu-icon">🔔</span>
              <span>Notifications</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('data-export');
              }}
              data-testid="nav-export-btn"
            >
              <span className="more-menu-icon">📥</span>
              <span>Export Data</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                setShowMoreMenu(false);
                onFeedback();
              }}
            >
              <span className="more-menu-icon">💬</span>
              <span>Send Feedback</span>
            </button>

            {user && (
              <>
                <div className="more-menu-divider"></div>
                <button
                  className="more-menu-item danger"
                  onClick={() => {
                    setShowMoreMenu(false);
                    onSignOut();
                  }}
                >
                  <span className="more-menu-icon">🚪</span>
                  <span>Sign Out</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Bottom Navigation */}
      <nav className="bottom-nav">
        <div className="bottom-nav-container">
          <button
            className={`nav-item ${isOnDashboard ? 'active' : ''}`}
            onClick={() => handleNavClick('dashboard')}
            aria-label="Home"
            data-testid="dashboard-btn"
          >
            <span className="nav-icon">🏠</span>
            <span className="nav-label">Home</span>
          </button>

          <button
            className={`nav-item ${isOnAddPage ? 'active' : ''}`}
            onClick={() => handleNavClick('add-vehicle')}
            aria-label="Add Vehicle"
            data-testid="add-vehicle-btn"
          >
            <span className="nav-icon">➕</span>
            <span className="nav-label">Add</span>
          </button>

          <button
            className={`nav-item ${currentPage === 'cost-analytics' ? 'active' : ''}`}
            onClick={() => handleNavClick('cost-analytics')}
            aria-label="Analytics"
            data-testid="nav-analytics-btn"
          >
            <span className="nav-icon">📊</span>
            <span className="nav-label">Analytics</span>
          </button>

          <button
            className={`nav-item ${showMoreMenu || isOnMorePage ? 'active' : ''}`}
            onClick={() => setShowMoreMenu(!showMoreMenu)}
            aria-label="More"
            aria-expanded={showMoreMenu}
            data-testid="settings-button"
          >
            <span className="nav-icon">⚙️</span>
            <span className="nav-label">More</span>
          </button>
        </div>
      </nav>
    </>
  );
}
