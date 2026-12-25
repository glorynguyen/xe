import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import { Button } from './ui';
import './Onboarding.css';

interface OnboardingProps {
  onNavigate: (page: Page) => void;
}

export default function Onboarding({ onNavigate }: OnboardingProps) {
  const { t } = useLanguage();
  return (
    <div className="onboarding-container" data-testid="onboarding-view">
      <div className="onboarding-hero">
        <span className="hero-emoji animate-bounce">🚗</span>
        <h1 className="onboarding-title">{t('welcomeDigitalGarage')}</h1>
        <p className="onboarding-subtitle">
          {t('onboardingIntro')}
        </p>
      </div>

      <div className="onboarding-steps-grid">
        <div className="onboarding-step-card">
          <div className="step-badge">1</div>
          <div className="step-icon">🚙</div>
          <h3>{t('addYourVehicle')}</h3>
          <p>
            {t('registerVehicleHint')}
          </p>
        </div>

        <div className="onboarding-step-card">
          <div className="step-badge">2</div>
          <div className="step-icon">🛢️</div>
          <h3>{t('logServiceHistory')}</h3>
          <p>
            {t('logServiceHint')}
          </p>
        </div>

        <div className="onboarding-step-card">
          <div className="step-badge">3</div>
          <div className="step-icon">🔔</div>
          <h3>{t('getSmartReminders')}</h3>
          <p>
            {t('smartRemindersHint')}
          </p>
        </div>
      </div>

      <div className="onboarding-actions">
        <Button
          variant="primary"
          className="btn-primary onboarding-btn-cta"
          onClick={() => onNavigate('add-vehicle')}
          data-testid="onboarding-add-vehicle-btn"
        >
          {t('addFirstVehicle')}
        </Button>
        <div className="onboarding-or">{t('or')}</div>
        <Button
          variant="secondary"
          className="btn-secondary onboarding-btn-import"
          onClick={() => onNavigate('data-export')}
          data-testid="onboarding-import-btn"
        >
          📥 {t('importBackupData')}
        </Button>
      </div>

      <p className="onboarding-footer-text">
        🔒 {t('offlinePrivacy')}
      </p>
    </div>
  );
}
