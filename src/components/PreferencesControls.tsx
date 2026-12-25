import { useId } from 'react';
import { useTheme } from '../hooks/useTheme';
import { useCurrency } from '../hooks/useCurrency';
import { useDistanceUnit } from '../hooks/useDistanceUnit';
import { useLanguage } from '../contexts/LanguageProvider';
import { SUPPORTED_CURRENCIES } from '../utils/currencies';
import { Select } from '../components/ui';
import '../styles/PreferencesControls.css';

const THEME_OPTIONS = [
  { value: 'light', icon: '☀️', key: 'light' },
  { value: 'dark', icon: '🌙', key: 'dark' },
  { value: 'system', icon: '🌓', key: 'auto' },
] as const;

const DISTANCE_OPTIONS = [
  { value: 'km', label: 'km' },
  { value: 'mi', label: 'mi' },
] as const;

/** Theme, language, distance unit and currency pickers shared by the settings and "More" menus. */
export default function PreferencesControls() {
  const id = useId();
  const { theme, setTheme } = useTheme();
  const { currency, setCurrency } = useCurrency();
  const { distanceUnit, setDistanceUnit } = useDistanceUnit();
  const { language, setLanguage, t } = useLanguage();
  const themeLabelId = `${id}-theme`;
  const distanceLabelId = `${id}-distance`;
  const currencyId = `${id}-currency`;
  const languageId = `${id}-language`;

  return (
    <div className="preferences-controls">
      <div className="menu-pref">
        <label htmlFor={languageId} className="menu-pref-label">{t('language')}</label>
        <select
          id={languageId}
          className="menu-pref-select"
          value={language}
          onChange={(event) => setLanguage(event.target.value as 'vi' | 'en')}
          data-testid="language-select"
        >
          <option value="vi">{t('vietnamese')}</option>
          <option value="en">{t('english')}</option>
        </select>
      </div>

      <div className="menu-pref" role="group" aria-labelledby={themeLabelId}>
        <span id={themeLabelId} className="menu-pref-label">{t('theme')}</span>
        <div className="segmented">
          {THEME_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="segmented-option"
              aria-pressed={theme === option.value}
              onClick={() => setTheme(option.value)}
            >
              <span aria-hidden="true">{option.icon}</span> {t(option.key)}
            </button>
          ))}
        </div>
      </div>

      <div className="menu-pref" role="group" aria-labelledby={distanceLabelId}>
        <span id={distanceLabelId} className="menu-pref-label">{t('distance')}</span>
        <div className="segmented">
          {DISTANCE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="segmented-option"
              aria-pressed={distanceUnit === option.value}
              onClick={() => setDistanceUnit(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="menu-pref">
        <label htmlFor={currencyId} className="menu-pref-label">{t('currency')}</label>
        <select
          id={currencyId}
          className="menu-pref-select"
          value={currency}
          onChange={(event) => setCurrency(event.target.value)}
        >
          {!SUPPORTED_CURRENCIES.some((option) => option.code === currency) && (
            <option value={currency}>{currency}</option>
          )}
          {SUPPORTED_CURRENCIES.map((option) => (
            <option key={option.code} value={option.code}>{option.label}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
