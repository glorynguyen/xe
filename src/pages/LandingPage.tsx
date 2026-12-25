import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Alert, Button } from '../components/ui';
import '../styles/LandingPage.css';

interface LandingPageProps {
  onNavigate: (page: 'dashboard') => void;
}

const GoogleSignInButton = ({
  text,
  onClick,
  loading,
}: {
  text: string;
  onClick: () => void;
  loading: boolean;
}) => (
  <Button className="google-signin-btn" variant="secondary" onClick={onClick} disabled={loading}>
    {loading ? (
      <span>Signing in...</span>
    ) : (
      <>
        <svg viewBox="0 0 24 24" width="20" height="20">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
          />
        </svg>
        <span>{text}</span>
      </>
    )}
  </Button>
);

export default function LandingPage({ onNavigate }: LandingPageProps) {
  const { signInWithGoogle } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    try {
      setLoading(true);
      setError(null);
      await signInWithGoogle();
      // User will be redirected to dashboard via useEffect in App.tsx
    } catch (err) {
      setError('Failed to sign in. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleEnterApp = () => {
    onNavigate('dashboard');
  };

  return (
    <div className="landing-page">
      <header className="landing-header">
        <div className="container">
          <a href="/" className="logo">
            🛢️ OilReminder.app
          </a>
          <nav>
            <a href="#features">Features</a>
            <a href="#maintenance-types">Maintenance</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#faq">FAQ</a>
            <Button className="btn-signin" variant="primary" onClick={handleGoogleSignIn}>
              {loading ? 'Signing in...' : 'Sign In'}
            </Button>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="container">
            <h1>Free Car Maintenance Tracker with Smart Reminders</h1>
            <p className="subtitle">
              Track oil changes, tire rotations, brake pads, battery replacements & more for all
              your vehicles. Get push notifications, log costs, export data — 100% free forever.
            </p>
            <div className="cta-container">
              <GoogleSignInButton
                text="Start Tracking — It's Free!"
                onClick={handleGoogleSignIn}
                loading={loading}
              />
              <div className="or-divider">OR</div>
              <Button
                className="btn-secondary"
                variant="secondary"
                onClick={handleEnterApp}
                data-testid="try-without-account-btn"
              >
                Try Without Account
              </Button>
              <p className="sub-cta">✨ No credit card. No ads. No premium tiers.</p>
              {error && <Alert variant="error" className="error-message">{error}</Alert>}
            </div>
          </div>
        </section>

        <section id="features" className="features">
          <div className="container">
            <h2>Everything You Need to Manage Vehicle Maintenance</h2>
            <p className="section-description">
              A complete auto maintenance schedule tracker — no premium tiers, no hidden fees.
            </p>
            <div className="features-grid">
              <div className="feature-card">
                <div className="feature-icon">🔔</div>
                <h3>Smart Push Notifications</h3>
                <p>
                  Get timely reminders when oil changes, tire rotations, or brake service are due —
                  based on mileage and time intervals you set.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">🚗</div>
                <h3>Unlimited Vehicle Tracking</h3>
                <p>
                  Track cars, motorcycles, trucks, and RVs — as many as you want. Manage your entire
                  fleet from one dashboard.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">💰</div>
                <h3>Maintenance Cost Tracker</h3>
                <p>
                  Log service costs with multi-currency support. See total spend per vehicle and
                  across your fleet on the dashboard.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">📊</div>
                <h3>Dashboard & Statistics</h3>
                <p>
                  At-a-glance overview of overdue services, upcoming maintenance, total spend, and
                  complete service history for every vehicle.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">📤</div>
                <h3>Export & Import Data</h3>
                <p>
                  Export your maintenance records to CSV, JSON, or PDF. Import data to migrate from
                  other apps or restore backups.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">🔧</div>
                <h3>Custom Reminder Types</h3>
                <p>
                  Beyond oil changes — create custom maintenance types for any service: transmission
                  fluid, coolant flush, air filter, and more.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">☁️</div>
                <h3>Cloud Sync Across Devices</h3>
                <p>
                  Sign in with Google to sync your vehicle maintenance log across phone, tablet, and
                  desktop automatically.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">📱</div>
                <h3>Works Offline — Install as App</h3>
                <p>
                  Install on your phone like a native app. Your car service records are always
                  available, even without internet.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">🔒</div>
                <h3>Privacy First</h3>
                <p>
                  Your vehicle data belongs to you. Use locally without an account, or sync with
                  Google securely. No data sold, no ads.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">⚙️</div>
                <h3>Per-Vehicle Settings</h3>
                <p>
                  Set custom maintenance intervals for each vehicle. Different oil change schedules
                  for your car vs. motorcycle — no problem.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">🌙</div>
                <h3>Dark & Light Mode</h3>
                <p>
                  Easy on the eyes in any lighting. Switch between dark and light themes to match
                  your preference.
                </p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">📏</div>
                <h3>Mileage & Odometer Log</h3>
                <p>
                  Track odometer readings with every service entry. Monitor your driving patterns
                  and predict upcoming maintenance needs.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="maintenance-types" className="maintenance-types">
          <div className="container">
            <h2>Track Every Type of Vehicle Service</h2>
            <p className="section-description">
              Built-in tracking for the most common auto maintenance tasks, plus unlimited custom
              types.
            </p>
            <div className="types-grid">
              <div className="type-card">
                <span className="type-icon">🛢️</span>
                <h3>Oil Change Tracker</h3>
                <p>
                  Never miss an oil change. Set intervals by miles or months and get reminded
                  automatically.
                </p>
              </div>
              <div className="type-card">
                <span className="type-icon">🛞</span>
                <h3>Tire Replacement Log</h3>
                <p>
                  Track tire rotations, replacements, and alignment. Know exactly when your tires
                  were last serviced.
                </p>
              </div>
              <div className="type-card">
                <span className="type-icon">🔧</span>
                <h3>Brake Pad Service</h3>
                <p>
                  Monitor brake pad wear and replacement schedules. Stay safe with timely brake
                  maintenance reminders.
                </p>
              </div>
              <div className="type-card">
                <span className="type-icon">🔋</span>
                <h3>Battery Replacement</h3>
                <p>
                  Track battery age and get reminded before it dies. Never get stranded with a dead
                  battery again.
                </p>
              </div>
              <div className="type-card">
                <span className="type-icon">➕</span>
                <h3>Custom Service Types</h3>
                <p>
                  Create your own: transmission fluid, coolant, air filter, spark plugs, cabin
                  filter — anything your vehicle needs.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="how-it-works">
          <div className="container">
            <h2>Start Tracking Maintenance in 30 Seconds</h2>
            <div className="steps-container">
              <div className="step">
                <div className="step-number">1</div>
                <h3>Sign Up Free</h3>
                <p>
                  One-click sign in with Google for cloud sync. Or skip and use the maintenance
                  tracker locally — your choice!
                </p>
              </div>
              <div className="step">
                <div className="step-number">2</div>
                <h3>Add Your Vehicles</h3>
                <p>
                  Add all your cars, motorcycles, and trucks. Set custom maintenance intervals —
                  takes less than a minute per vehicle.
                </p>
              </div>
              <div className="step">
                <div className="step-number">3</div>
                <h3>Log & Get Reminded</h3>
                <p>
                  Record service visits with costs. Receive push notifications when it's time for
                  oil changes, tire service, or any maintenance.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="faq" className="faq-section">
          <div className="container">
            <h2>Frequently Asked Questions</h2>
            <div className="faq-grid">
              <details className="faq-item">
                <summary>Is OilReminder really 100% free?</summary>
                <p>
                  Yes! There are no premium tiers, no hidden fees, and no ads. Track unlimited
                  vehicles and maintenance records at no cost, forever.
                </p>
              </details>
              <details className="faq-item">
                <summary>What types of vehicle maintenance can I track?</summary>
                <p>
                  Built-in support for oil changes, tire replacements, brake pads, and battery
                  service. Plus, you can create unlimited custom maintenance types for any service
                  your vehicle needs.
                </p>
              </details>
              <details className="faq-item">
                <summary>Does the app work offline?</summary>
                <p>
                  Yes! OilReminder is a Progressive Web App (PWA) that works fully offline. Install
                  it on your phone and access your maintenance records anytime, even without
                  internet.
                </p>
              </details>
              <details className="faq-item">
                <summary>Can I track maintenance costs?</summary>
                <p>
                  Absolutely. Log the cost of each service with multi-currency support. Your
                  dashboard shows total spend per vehicle and across your entire fleet.
                </p>
              </details>
              <details className="faq-item">
                <summary>Can I export my maintenance data?</summary>
                <p>
                  Yes — export to CSV, JSON, or PDF anytime. You can also import data to migrate
                  from another app or restore from a backup.
                </p>
              </details>
              <details className="faq-item">
                <summary>Do I need to create an account?</summary>
                <p>
                  No. You can use the app entirely offline without an account. Sign in with Google
                  only if you want cloud sync and push notifications across devices.
                </p>
              </details>
            </div>
          </div>
        </section>

        <section className="cta-section">
          <div className="final-cta-content">
            <h2>Start Tracking Your Car Maintenance Today</h2>
            <p>
              Join vehicle owners who never miss an oil change, tire rotation, or brake service.
              Free forever.
            </p>
            <GoogleSignInButton
              text="Get Started — It's Free Forever"
              onClick={handleGoogleSignIn}
              loading={loading}
            />
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="container">
          <p>
            &copy; {new Date().getFullYear()} OilReminder.app — Free Car Maintenance Tracker &
            Service Reminder. All rights reserved.
          </p>
        </div>
      </footer>
    </div>
  );
}
