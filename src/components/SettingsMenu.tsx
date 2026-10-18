import { useState, useRef, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import PreferencesControls from './PreferencesControls';
import { Page } from '../types';
import { APP_VERSION_INFO, formatVersion } from '../utils/appVersion';
import '../styles/SettingsMenu.css';

interface SettingsMenuProps {
  onNavigate: (page: Page) => void;
  onFeedback: () => void;
  onSignOut: () => void;
}

export default function SettingsMenu({ onNavigate, onFeedback, onSignOut }: SettingsMenuProps) {
  const { profile, profileStatus } = useAuth();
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
        aria-label="Settings Menu"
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
          <span>Today</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('manage-reminder-types'))}
          data-testid="nav-reminders-btn"
        >
          <span className="menu-icon">📋</span>
          <span>Manage Reminder Types</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('calendar'))}
          data-testid="nav-calendar-btn"
        >
          <span className="menu-icon">📅</span>
          <span>Schedule Calendar</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('cost-analytics'))}
          data-testid="nav-analytics-btn"
        >
          <span className="menu-icon">📈</span>
          <span>Cost Analytics</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('tco-dashboard'))}
          data-testid="nav-tco-btn"
        >
          <span className="menu-icon">💰</span>
          <span>Total Cost of Ownership</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('warranty-center'))}
          data-testid="nav-warranty-btn"
        >
          <span className="menu-icon">🧾</span>
          <span>Warranty Center</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('service-providers'))}
          data-testid="nav-providers-btn"
        >
          <span className="menu-icon">🏪</span>
          <span>Service Providers</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('fuel-tracker'))}
          data-testid="nav-fuel-btn"
        >
          <span className="menu-icon">⛽</span>
          <span>Fuel Tracker</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('parts-inventory'))}
          data-testid="nav-parts-btn"
        >
          <span className="menu-icon">🧩</span>
          <span>Parts Inventory</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('vehicle-documents'))}
          data-testid="nav-documents-btn"
        >
          <span className="menu-icon">📁</span>
          <span>Vehicle Documents</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('notification-settings'))}
          data-testid="nav-notifications-btn"
        >
          <span className="menu-icon">🔔</span>
          <span>Notifications</span>
        </button>

        <button
          className="menu-item"
          onClick={() => handleMenuClick(() => onNavigate('data-export'))}
          data-testid="nav-export-btn"
        >
          <span className="menu-icon">📥</span>
          <span>Export Data</span>
        </button>

        {isAdmin && (
          <button
            className="menu-item admin-item"
            onClick={() => handleMenuClick(() => onNavigate('admin-dashboard'))}
          >
            <span className="menu-icon">🛡️</span>
            <span>Admin Dashboard</span>
          </button>
        )}

        <button
          className="menu-item"
          onClick={() => window.open('https://ko-fi.com/nguyenbavinh', '_blank', 'noopener')}
          data-testid="nav-kofi-btn"
        >
          <span className="menu-icon">☕</span>
          <span>Support Development</span>
        </button>

        <button className="menu-item" onClick={() => handleMenuClick(onFeedback)}>
          <span className="menu-icon">💬</span>
          <span>Send Feedback</span>
        </button>

        <div className="menu-divider"></div>

        <button className="menu-item danger" onClick={() => handleMenuClick(onSignOut)}>
          <span className="menu-icon">🚪</span>
          <span>Sign Out</span>
        </button>

        <div className="menu-version" data-testid="app-version" title={APP_VERSION_INFO.buildTime}>
          {formatVersion(APP_VERSION_INFO)}
        </div>
      </div>
    </div>
  );
}
