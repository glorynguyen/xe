import { useCallback, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { hapticLight } from '../utils/haptics';
import { Page } from '../types';
import LogSheet from './LogSheet';
import PreferencesControls from './PreferencesControls';
import '../styles/BottomNav.css';

interface BottomNavProps {
  currentPage: Page;
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
  onFeedback: () => void;
  onSignOut: () => void;
  /** Vehicle currently in view, used as the default vehicle in the log sheet. */
  contextVehicleId?: string | null;
}

const GARAGE_PAGES: Page[] = [
  'dashboard',
  'vehicle-detail',
  'add-vehicle',
  'edit-vehicle',
  'vehicle-settings',
  'add-oil-change',
  'add-maintenance-record',
  'view-maintenance-record',
  'edit-oil-change',
];

const INSIGHTS_PAGES: Page[] = ['cost-analytics', 'tco-dashboard'];

export default function BottomNav({
  currentPage,
  onNavigate,
  onFeedback,
  onSignOut,
  contextVehicleId,
}: BottomNavProps) {
  const { user, profile, profileStatus } = useAuth();
  const isAdmin = profileStatus === 'ready' && profile?.role === 'admin';
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showLogSheet, setShowLogSheet] = useState(false);
  const closeLogSheet = useCallback(() => setShowLogSheet(false), []);

  const isOnToday = currentPage === 'today';
  const isOnGarage = GARAGE_PAGES.includes(currentPage);
  const isOnInsights = INSIGHTS_PAGES.includes(currentPage);
  const isOnMorePage = [
    'admin-dashboard',
    'admin-feedback',
    'calendar',
    'inspection-checklist',
    'notification-settings',
    'about',
    'data-export',
    'manage-reminder-types',
    'maintenance-templates',
    'warranty-center',
    'service-providers',
    'fuel-tracker',
    'parts-inventory',
    'vehicle-documents',
  ].includes(currentPage);

  const handleNavClick = (page: Page, vehicleId?: string) => {
    hapticLight();
    if (vehicleId === undefined) {
      onNavigate(page);
    } else {
      onNavigate(page, vehicleId);
    }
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

          <div className="more-menu-prefs">
            <PreferencesControls />
          </div>

          <div className="more-menu-items">
            {isAdmin && (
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
                handleNavClick('manage-reminder-types');
              }}
              data-testid="nav-reminders-btn"
            >
              <span className="more-menu-icon">🔁</span>
              <span>Reminder Types</span>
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
                handleNavClick('about');
              }}
              data-testid="nav-about-btn"
            >
              <span className="more-menu-icon">ℹ️</span>
              <span>About OilReminder</span>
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

      {showLogSheet && (
        <LogSheet
          onClose={closeLogSheet}
          onNavigate={(page, vehicleId) => handleNavClick(page, vehicleId)}
          contextVehicleId={contextVehicleId}
        />
      )}

      {/* Primary navigation: bottom bar on mobile, side rail on wider screens */}
      <nav className="bottom-nav" aria-label="Main">
        <div className="bottom-nav-container">
          <button
            className={`nav-item ${isOnToday ? 'active' : ''}`}
            onClick={() => handleNavClick('today')}
            aria-label="Today"
            aria-current={isOnToday ? 'page' : undefined}
            data-testid="nav-today-btn"
          >
            <span className="nav-icon" aria-hidden="true">
              📋
            </span>
            <span className="nav-label">Today</span>
          </button>

          <button
            className={`nav-item ${isOnGarage ? 'active' : ''}`}
            onClick={() => handleNavClick('dashboard')}
            aria-label="Garage"
            aria-current={currentPage === 'dashboard' ? 'page' : undefined}
            data-testid="dashboard-btn"
          >
            <span className="nav-icon" aria-hidden="true">
              🚗
            </span>
            <span className="nav-label">Garage</span>
          </button>

          <button
            className="nav-item nav-item-log"
            onClick={() => {
              hapticLight();
              setShowMoreMenu(false);
              setShowLogSheet(true);
            }}
            aria-label="Log service, fuel or odometer"
            aria-haspopup="dialog"
            data-testid="nav-log-btn"
          >
            <span className="nav-icon" aria-hidden="true">
              ＋
            </span>
            <span className="nav-label">Log</span>
          </button>

          <button
            className={`nav-item ${isOnInsights ? 'active' : ''}`}
            onClick={() => handleNavClick('cost-analytics')}
            aria-label="Insights"
            aria-current={isOnInsights ? 'page' : undefined}
            data-testid="nav-analytics-btn"
          >
            <span className="nav-icon" aria-hidden="true">
              📊
            </span>
            <span className="nav-label">Insights</span>
          </button>

          <button
            className={`nav-item ${showMoreMenu || isOnMorePage ? 'active' : ''}`}
            onClick={() => setShowMoreMenu(!showMoreMenu)}
            aria-label="More"
            aria-expanded={showMoreMenu}
            data-testid="settings-button"
          >
            <span className="nav-icon" aria-hidden="true">
              ☰
            </span>
            <span className="nav-label">More</span>
          </button>
        </div>
      </nav>
    </>
  );
}
