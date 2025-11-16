import { useState } from 'react';
// import { useAuth } from '../contexts/AuthContext';
import '../styles/LandingPage.css';

interface LandingPageProps {
  onNavigate: (page: 'dashboard') => void;
}

export default function LandingPage({ onNavigate }: LandingPageProps) {
  // const { signInWithGoogle } = useAuth();
  // const [loading, setLoading] = useState(false);
  // const [error, setError] = useState<string | null>(null);
  const [showComingSoon, setShowComingSoon] = useState(false);

  const handleGoogleSignIn = async () => {
    setShowComingSoon(true);
    return;
    // try {
    //   setLoading(true);
    //   setError(null);
    //   await signInWithGoogle();
    // } catch (err) {
    //   setError('Failed to sign in. Please try again.');
    //   console.error(err);
    // } finally {
    //   setLoading(false);
    // }
  };

  const handleEnterApp = () => {
    onNavigate('dashboard');
  };

  // const GoogleSignInButton = ({ text }: { text: string }) => (
  //   <button
  //     className="google-signin-btn"
  //     onClick={handleGoogleSignIn}
  //     disabled={loading}
  //   >
  //     {loading ? (
  //       <span>Signing in...</span>
  //     ) : (
  //       <>
  //         <svg viewBox="0 0 24 24" width="20" height="20">
  //           <path
  //             fill="#4285F4"
  //             d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
  //           />
  //           <path
  //             fill="#34A853"
  //             d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
  //           />
  //           <path
  //             fill="#FBBC05"
  //             d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
  //           />
  //           <path
  //             fill="#EA4335"
  //             d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
  //           />
  //         </svg>
  //         <span>{text}</span>
  //       </>
  //     )}
  //   </button>
  // );

  return (
    <div className="landing-page">
      <header className="landing-header">
        <div className="container">
          <a href="/" className="logo">
            🛢️ OilReminder.app
          </a>
          <nav>
            <a href="#features">Features</a>
            <a href="#how-it-works">How It Works</a>
            <button className="btn-signin" onClick={handleGoogleSignIn}>Sign In</button>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="container">
            {/* Main H1 for SEO */}
            <h1>Never Forget an Oil Change Again</h1>
            <p className="subtitle">
              The simple, free app for tracking vehicle maintenance and getting timely reminders on any device.
            </p>
            <div className="cta-container">
              <button className="btn-primary" onClick={handleEnterApp}>
                Try Without Account
              </button>
              {/* <GoogleSignInButton text="Sign Up with Google (Coming Soon)" /> */}
              <p className="sub-cta">Free forever. No credit card required.</p>
              {/* {error && <p className="error-message">{error}</p>} */}
            </div>
          </div>
        </section>

        <section id="features" className="features">
          <div className="container">
            <h2>Track everything, worry about nothing.</h2>
            <p className="section-description">
              OilReminder is more than just a reminder app. It's your vehicle's digital logbook.
            </p>
            <div className="features-grid">
              <div className="feature-card">
                <div className="feature-icon">🔔</div>
                <h3>Smart Reminders (Coming Soon)</h3>
                <p>Get push notifications based on mileage or date, so you always change your oil on time.</p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">🚗</div>
                <h3>Multi-Vehicle Support</h3>
                <p>Manage your entire garage. Perfect for families with multiple cars or motorcycle enthusiasts.</p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">📊</div>
                <h3>Complete History</h3>
                <p>Keep a detailed log of every oil change, including date, odometer, and notes, all in one place.</p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">📱</div>
                <h3>Works Everywhere, Even Offline</h3>
                <p>Install on your phone like a native app. Your data is always available, with or without an internet connection.</p>
              </div>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="how-it-works">
          <div className="container">
            <h2>Get Started in 30 Seconds</h2>
            <div className="steps-container">
              <div className="step">
                <div className="step-number">1</div>
                <h3>Enter the App</h3>
                <p>Start using the app instantly without an account. All data is stored locally on your device for privacy and offline access.</p>
              </div>
              <div className="step">
                <div className="step-number">2</div>
                <h3>Add Your Vehicle</h3>
                <p>Enter a nickname for your car or bike and set your desired oil change intervals. Everything works offline!</p>
              </div>
              <div className="step">
                <div className="step-number">3</div>
                <h3>Log Your First Oil Change</h3>
                <p>Add your last oil change record, and we'll calculate when your next one is due. Upgrade later for cloud sync and push notifications (coming soon).</p>
              </div>
            </div>
          </div>
        </section>

        <section className="cta-section">
          <div className="container">
            <h2>Take Control of Your Vehicle Maintenance Today</h2>
            <p>Extend your engine's life and save money on repairs. It's simple and free.</p>
            {/* <GoogleSignInButton text="Sign Up with Google" /> */}
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="container">
          <p>&copy; {new Date().getFullYear()} OilReminder.app. All rights reserved.</p>
        </div>
      </footer>

      {showComingSoon && (
        <div className="modal-overlay" onClick={() => setShowComingSoon(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>🚧 Coming Soon!</h3>
            <p>Cloud sync, multi-device access, and push notifications are coming with our premium plans. For now, enjoy local tracking!</p>
            <button className="btn-primary" onClick={() => setShowComingSoon(false)}>
              Got It
            </button>
          </div>
        </div>
      )}
    </div>
  );
}