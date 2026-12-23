import { useState, useRef, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import PreferencesControls from './PreferencesControls';
import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import { APP_VERSION_INFO, formatVersion } from '../utils/appVersion';
import '../styles/SettingsMenu.css';

interface SettingsMenuProps {
  onNavigate: (page: Page) => void;
  onFeedback: () => void;
  onSignOut: () => void;
}

export default function SettingsMenu({ onNavigate, onFeedback, onSignOut }: SettingsMenuProps) {
  const { profile, profileStatus } = useAuth();
  const { t } = useLanguage();
  const isAdmin = profileStatus === 'ready' && profile?.role === 'admin';
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Effect to lock body scroll when sidebar is open on mobile
  useEffect(() => {
    if (isOpen && window.innerWidth <= 768) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'auto';
    }
    // Cleanup function to restore scroll
    return () => {
      document.body.style.overflow = 'auto';
    };
  }, [isOpen]);

  const handleMenuClick = (action: () => void) => {
    action();
    setIsOpen(false);
  };

  return (
    <div className={`settings-menu ${isOpen ? 'is-open' : ''}`} ref={menuRef}>
      <button
        className="settings-trigger"
        onClick={() => setIsOpen(!isOpen)}
        aria-label={t('settingsMenu')}
        aria-expanded={isOpen}
        data-testid="settings-button"
      >
        ⚙️
      </button>

      <div className="settings-backdrop" onClick={() => setIsOpen(false)}></div>

      <div className="settings-dropdown">
        <PreferencesControls />

        <div className="menu-divider"></div>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('today'))}
          data-testid="nav-dashboard-btn"
        >
          <span className="menu-icon">📋</span>
          <span>{t('today')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('manage-reminder-types'))}
          data-testid="nav-reminders-btn"
        >
          <span className="menu-icon">📋</span>
          <span>{t('manageReminderTypes')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('calendar'))}
          data-testid="nav-calendar-btn"
        >
          <span className="menu-icon">📅</span>
          <span>{t('scheduleCalendar')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('cost-analytics'))}
          data-testid="nav-analytics-btn"
        >
          <span className="menu-icon">📈</span>
          <span>{t('costAnalytics')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('tco-dashboard'))}
          data-testid="nav-tco-btn"
        >
          <span className="menu-icon">💰</span>
          <span>{t('totalCostOwnership')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('warranty-center'))}
          data-testid="nav-warranty-btn"
        >
          <span className="menu-icon">🧾</span>
          <span>{t('warrantyCenter')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('service-providers'))}
          data-testid="nav-providers-btn"
        >
          <span className="menu-icon">🏪</span>
          <span>{t('serviceProviders')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('fuel-tracker'))}
          data-testid="nav-fuel-btn"
        >
          <span className="menu-icon">⛽</span>
          <span>{t('fuelTracker')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('parts-inventory'))}
          data-testid="nav-parts-btn"
        >
          <span className="menu-icon">🧩</span>
          <span>{t('partsInventory')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('vehicle-documents'))}
          data-testid="nav-documents-btn"
        >
          <span className="menu-icon">📁</span>
          <span>{t('vehicleDocuments')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('notification-settings'))}
          data-testid="nav-notifications-btn"
        >
          <span className="menu-icon">🔔</span>
          <span>{t('notifications')}</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('data-export'))}
          data-testid="nav-export-btn"
        >
          <span className="menu-icon">📥</span>
          <span>{t('exportData')}</span>
        </button>

        {isAdmin && (
          <button
            className="menu-item admin-item"
            onClick={() => handleMenuClick(() => onNavigate('admin-dashboard'))}
          >
            <span className="menu-icon">🛡️</span>
            <span>{t('adminDashboard')}</span>
          </button>
        )}

        <button
          className="menu-item"
          onClick={() => window.open('https://ko-fi.com/nguyenbavinh', '_blank', 'noopener')}
          data-testid="nav-kofi-btn"
        >
          <span className="menu-icon">☕</span>
          <span>{t('supportDevelopment')}</span>
        </button>

        <button className="menu-item" onClick={() => handleMenuClick(onFeedback)}>
          <span className="menu-icon">💬</span>
          <span>{t('sendFeedback')}</span>
        </button>

        <div className="menu-divider"></div>

        <button className="menu-item danger" onClick={() => handleMenuClick(onSignOut)}>
          <span className="menu-icon">🚪</span>
          <span>{t('signOut')}</span>
        </button>

        <div className="menu-version" data-testid="app-version" title={APP_VERSION_INFO.buildTime}>
          {formatVersion(APP_VERSION_INFO)}
        </div>
      </div>
    </div>
  );
}
