import { useCallback, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { hapticLight } from '../utils/haptics';
import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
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
  const { t } = useLanguage();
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
            <h3>{t('moreOptions')}</h3>
            <button
              className="close-more-menu"
              onClick={() => setShowMoreMenu(false)}
              type="button"
              aria-label={t('closeMenu')}
            >
              <svg
                aria-hidden="true"
                focusable="false"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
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
                <span>{t('adminDashboard')}</span>
              </button>
            )}

            <p className="more-menu-group-title">{t('groupVehicleTools')}</p>
            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('calendar');
              }}
              data-testid="nav-calendar-btn"
            >
              <span className="more-menu-icon">📅</span>
              <span>{t('scheduleCalendar')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('inspection-checklist');
              }}
              data-testid="nav-checklist-btn"
            >
              <span className="more-menu-icon">📋</span>
              <span>{t('preTripInspection')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('maintenance-templates');
              }}
              data-testid="nav-templates-btn"
            >
              <span className="more-menu-icon">🧰</span>
              <span>{t('maintenanceTemplates')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('manage-reminder-types');
              }}
              data-testid="nav-reminders-btn"
            >
              <span className="more-menu-icon">🔁</span>
              <span>{t('reminderTypes')}</span>
            </button>

            <p className="more-menu-group-title">{t('groupVehicleRecords')}</p>
            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('warranty-center');
              }}
              data-testid="nav-warranty-btn"
            >
              <span className="more-menu-icon">🧾</span>
              <span>{t('warrantyCenter')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('service-providers');
              }}
              data-testid="nav-providers-btn"
            >
              <span className="more-menu-icon">🏪</span>
              <span>{t('serviceProviders')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('fuel-tracker');
              }}
              data-testid="nav-fuel-btn"
            >
              <span className="more-menu-icon">⛽</span>
              <span>{t('fuelTracker')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('parts-inventory');
              }}
              data-testid="nav-parts-btn"
            >
              <span className="more-menu-icon">🧩</span>
              <span>{t('partsInventory')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('vehicle-documents');
              }}
              data-testid="nav-documents-btn"
            >
              <span className="more-menu-icon">📁</span>
              <span>{t('vehicleDocuments')}</span>
            </button>

            <p className="more-menu-group-title">{t('groupAppSettings')}</p>
            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('about');
              }}
              data-testid="nav-about-btn"
            >
              <span className="more-menu-icon">ℹ️</span>
              <span>{t('about')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('notification-settings');
              }}
              data-testid="nav-notifications-btn"
            >
              <span className="more-menu-icon">🔔</span>
              <span>{t('notifications')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                handleNavClick('data-export');
              }}
              data-testid="nav-export-btn"
            >
              <span className="more-menu-icon">📥</span>
              <span>{t('exportData')}</span>
            </button>

            <button
              className="more-menu-item"
              onClick={() => {
                setShowMoreMenu(false);
                onFeedback();
              }}
            >
              <span className="more-menu-icon">💬</span>
              <span>{t('sendFeedback')}</span>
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
                  <span>{t('signOut')}</span>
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
      <nav className="bottom-nav" aria-label={t('mainNavigation')}>
        <div className="bottom-nav-container">
          <button
            className={`nav-item ${isOnToday ? 'active' : ''}`}
            onClick={() => handleNavClick('today')}
            aria-label={t('today')}
            aria-current={isOnToday ? 'page' : undefined}
            data-testid="nav-today-btn"
          >
            <span className="nav-icon" aria-hidden="true">
              📋
            </span>
            <span className="nav-label">{t('today')}</span>
          </button>

          <button
            className={`nav-item ${isOnGarage ? 'active' : ''}`}
            onClick={() => handleNavClick('dashboard')}
            aria-label={t('garage')}
            aria-current={currentPage === 'dashboard' ? 'page' : undefined}
            data-testid="dashboard-btn"
          >
            <span className="nav-icon" aria-hidden="true">
              🚗
            </span>
            <span className="nav-label">{t('garage')}</span>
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
            aria-label={t('insights')}
            aria-current={isOnInsights ? 'page' : undefined}
            data-testid="nav-analytics-btn"
          >
            <span className="nav-icon" aria-hidden="true">
              📊
            </span>
            <span className="nav-label">{t('insights')}</span>
          </button>

          <button
            className={`nav-item ${showMoreMenu || isOnMorePage ? 'active' : ''}`}
            onClick={() => setShowMoreMenu(!showMoreMenu)}
            aria-label={t('more')}
            aria-expanded={showMoreMenu}
            data-testid="settings-button"
          >
            <span className="nav-icon" aria-hidden="true">
              ☰
            </span>
            <span className="nav-label">{t('more')}</span>
          </button>
        </div>
      </nav>
    </>
  );
}
