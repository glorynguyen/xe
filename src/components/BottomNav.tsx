import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';

export type Page = 'dashboard' | 'vehicle-detail' | 'add-vehicle' | 'add-oil-change' | 'vehicle-settings' | 'notification-settings' | 'data-export';

interface BottomNavProps {
    currentPage: Page;
    onNavigate: (page: Page) => void;
    onFeedback: () => void;
    onSignOut: () => void;
}

export default function BottomNav({ currentPage, onNavigate, onFeedback, onSignOut }: BottomNavProps) {
    const { user } = useAuth();
    const [showMoreMenu, setShowMoreMenu] = useState(false);

    // Determine if we're on the dashboard or a related page
    const isOnDashboard = currentPage === 'dashboard';
    const isOnAddPage = currentPage === 'add-vehicle' || currentPage === 'add-oil-change';

    const handleNavClick = (page: Page) => {
        onNavigate(page);
        setShowMoreMenu(false);
    };

    return (
        <>
            {/* Backdrop for more menu */}
            {showMoreMenu && (
                <div
                    className="more-menu-backdrop"
                    onClick={() => setShowMoreMenu(false)}
                    style={{
                        position: 'fixed',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(0, 0, 0, 0.5)',
                        zIndex: 999,
                    }}
                />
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
                        <button
                            className="more-menu-item"
                            onClick={() => {
                                handleNavClick('notification-settings');
                            }}
                        >
                            <span className="more-menu-icon">🔔</span>
                            <span>Notifications</span>
                        </button>

                        <button
                            className="more-menu-item"
                            onClick={() => {
                                handleNavClick('data-export');
                            }}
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
                    >
                        <span className="nav-icon">🏠</span>
                        <span className="nav-label">Home</span>
                    </button>

                    <button
                        className={`nav-item ${isOnAddPage ? 'active' : ''}`}
                        onClick={() => handleNavClick('add-vehicle')}
                        aria-label="Add Vehicle"
                    >
                        <span className="nav-icon">➕</span>
                        <span className="nav-label">Add</span>
                    </button>

                    <button
                        className={`nav-item ${currentPage === 'data-export' ? 'active' : ''}`}
                        onClick={() => handleNavClick('data-export')}
                        aria-label="Export"
                    >
                        <span className="nav-icon">📊</span>
                        <span className="nav-label">Export</span>
                    </button>

                    <button
                        className={`nav-item ${showMoreMenu ? 'active' : ''}`}
                        onClick={() => setShowMoreMenu(!showMoreMenu)}
                        aria-label="More"
                    >
                        <span className="nav-icon">⚙️</span>
                        <span className="nav-label">More</span>
                    </button>
                </div>
            </nav>

            <style>{`
        .more-menu {
          position: fixed;
          bottom: calc(70px + env(safe-area-inset-bottom));
          left: 0;
          right: 0;
          background-color: white;
          border-top-left-radius: 16px;
          border-top-right-radius: 16px;
          box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.15);
          z-index: 1000;
          animation: slideUp 0.3s ease-out;
          max-height: 60vh;
          overflow-y: auto;
        }

        @keyframes slideUp {
          from {
            transform: translateY(100%);
            opacity: 0;
          }
          to {
            transform: translateY(0);
            opacity: 1;
          }
        }

        .more-menu-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 1.25rem 1.5rem;
          border-bottom: 1px solid #e0e0e0;
        }

        .more-menu-header h3 {
          margin: 0;
          font-size: 1.25rem;
          color: #333;
        }

        .close-more-menu {
          background: none;
          border: none;
          font-size: 2rem;
          color: #666;
          cursor: pointer;
          padding: 0;
          width: 32px;
          height: 32px;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: color 0.2s;
        }

        .close-more-menu:hover {
          color: #333;
        }

        .more-menu-items {
          padding: 0.5rem 0;
        }

        .more-menu-item {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 1rem;
          padding: 1rem 1.5rem;
          background: none;
          border: none;
          text-align: left;
          cursor: pointer;
          transition: background-color 0.2s;
          color: #333;
          font-size: 1rem;
        }

        .more-menu-item:hover {
          background-color: #f8f8f8;
        }

        .more-menu-item:active {
          background-color: #f0f0f0;
        }

        .more-menu-item.danger {
          color: #dc3545;
        }

        .more-menu-item.danger:hover {
          background-color: #fff5f5;
        }

        .more-menu-icon {
          font-size: 1.5rem;
          width: 32px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .more-menu-divider {
          height: 1px;
          background-color: #e0e0e0;
          margin: 0.5rem 0;
        }

        /* Adjust for devices with notches */
        @supports (padding: env(safe-area-inset-bottom)) {
          .more-menu {
            bottom: calc(70px + env(safe-area-inset-bottom));
          }
        }

        /* Tablet and desktop - hide everything */
        @media (min-width: 769px) {
          .more-menu-backdrop,
          .more-menu {
            display: none !important;
          }
        }
      `}</style>
        </>
    );
}