import { Page } from '../types';
import './Onboarding.css';

interface OnboardingProps {
  onNavigate: (page: Page) => void;
}

export default function Onboarding({ onNavigate }: OnboardingProps) {
  return (
    <div className="onboarding-container" data-testid="onboarding-view">
      <div className="onboarding-hero">
        <span className="hero-emoji animate-bounce">🚗</span>
        <h1 className="onboarding-title">Welcome to your digital garage</h1>
        <p className="onboarding-subtitle">
          OilReminder helps you log maintenance, track costs, and get smart reminders so your
          vehicles stay in peak condition. Let's get started!
        </p>
      </div>

      <div className="onboarding-steps-grid">
        <div className="onboarding-step-card">
          <div className="step-badge">1</div>
          <div className="step-icon">🚙</div>
          <h3>Add Your Vehicle</h3>
          <p>
            Register your car, motorcycle, or truck with nickname, model, year, and current mileage.
          </p>
        </div>

        <div className="onboarding-step-card">
          <div className="step-badge">2</div>
          <div className="step-icon">🛢️</div>
          <h3>Log Service History</h3>
          <p>
            Easily record oil changes, tire rotations, or custom maintenance tasks and track
            expenses.
          </p>
        </div>

        <div className="onboarding-step-card">
          <div className="step-badge">3</div>
          <div className="step-icon">🔔</div>
          <h3>Get Smart Reminders</h3>
          <p>
            We automatically calculate and predict when your next service is due based on date or
            driving habits.
          </p>
        </div>
      </div>

      <div className="onboarding-actions">
        <button
          className="btn-primary onboarding-btn-cta"
          onClick={() => onNavigate('add-vehicle')}
          data-testid="onboarding-add-vehicle-btn"
        >
          Add Your First Vehicle
        </button>
        <div className="onboarding-or">or</div>
        <button
          className="btn-secondary onboarding-btn-import"
          onClick={() => onNavigate('data-export')}
          data-testid="onboarding-import-btn"
        >
          📥 Import Backup Data
        </button>
      </div>

      <p className="onboarding-footer-text">
        🔒 Works 100% offline. Your data belongs to you and is stored locally on this device.
      </p>
    </div>
  );
}
