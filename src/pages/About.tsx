import '../styles/About.css';
import { useLanguage } from '../contexts/LanguageProvider';

function formatBuildTime(value: string, locale: string, unavailable: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return unavailable;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export default function About() {
  const { t, locale } = useLanguage();
  const version = __APP_VERSION__ || '0.0.0-development';
  const commit = __APP_COMMIT__ || 'unknown';
  const buildTime = __APP_BUILD_TIME__ || '';

  return (
    <main className="about-page">
      <header className="about-header">
        <div className="about-app-icon" aria-hidden="true">🚗</div>
        <h1>OilReminder</h1>
        <p>{t('vehicleMaintenanceMadeEasy')}</p>
      </header>

      <section className="about-version-card" aria-labelledby="about-version-heading">
        <h2 id="about-version-heading">{t('applicationVersion')}</h2>
        <p className="about-version" data-testid="app-version">{version}</p>
        <dl className="about-build-details">
          <div>
            <dt>{t('build')}</dt>
            <dd data-testid="app-commit">{commit}</dd>
          </div>
          <div>
            <dt>{t('built')}</dt>
            <dd data-testid="app-build-time">{formatBuildTime(buildTime, locale, t('unavailable'))}</dd>
          </div>
        </dl>
      </section>

      <p className="about-footer">{t('keepVehicleGoodShape')}</p>
    </main>
  );
}
