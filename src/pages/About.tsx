import '../styles/About.css';

function formatBuildTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export default function About() {
  const version = __APP_VERSION__ || '0.0.0-development';
  const commit = __APP_COMMIT__ || 'unknown';
  const buildTime = __APP_BUILD_TIME__ || '';

  return (
    <main className="about-page">
      <header className="about-header">
        <div className="about-app-icon" aria-hidden="true">🚗</div>
        <h1>OilReminder</h1>
        <p>Vehicle maintenance, made easier.</p>
      </header>

      <section className="about-version-card" aria-labelledby="about-version-heading">
        <h2 id="about-version-heading">Application version</h2>
        <p className="about-version" data-testid="app-version">{version}</p>
        <dl className="about-build-details">
          <div>
            <dt>Build</dt>
            <dd data-testid="app-commit">{commit}</dd>
          </div>
          <div>
            <dt>Built</dt>
            <dd data-testid="app-build-time">{formatBuildTime(buildTime)}</dd>
          </div>
        </dl>
      </section>

      <p className="about-footer">OilReminder · Keep your vehicle in good shape.</p>
    </main>
  );
}
