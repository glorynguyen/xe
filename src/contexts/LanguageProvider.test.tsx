import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LanguageProvider, useLanguage } from './LanguageProvider';

function LanguageProbe() {
  const { language, locale, setLanguage, t } = useLanguage();

  return (
    <div>
      <span data-testid="language">{language}</span>
      <span data-testid="locale">{locale}</span>
      <span data-testid="today">{t('today')}</span>
      <button onClick={() => setLanguage('vi')}>Vietnamese</button>
      <button onClick={() => setLanguage('en')}>English</button>
    </div>
  );
}

const originalLanguagesDescriptor = Object.getOwnPropertyDescriptor(navigator, 'languages');

describe('LanguageProvider', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    document.documentElement.lang = '';
    if (originalLanguagesDescriptor) {
      Object.defineProperty(navigator, 'languages', originalLanguagesDescriptor);
    }
  });

  it('detects Vietnamese from the browser language on first launch', () => {
    Object.defineProperty(navigator, 'languages', {
      configurable: true,
      value: ['vi-VN', 'en-US'],
    });

    render(
      <LanguageProvider>
        <LanguageProbe />
      </LanguageProvider>,
    );

    expect(screen.getByTestId('language')).toHaveTextContent('vi');
    expect(screen.getByTestId('today')).toHaveTextContent('Hôm nay');
    expect(document.documentElement.lang).toBe('vi');
  });

  it('persists a manually selected language and updates the locale', () => {
    localStorage.setItem('xe.language', 'en');

    render(
      <LanguageProvider>
        <LanguageProbe />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Vietnamese' }));

    expect(screen.getByTestId('language')).toHaveTextContent('vi');
    expect(screen.getByTestId('locale')).toHaveTextContent('vi-VN');
    expect(screen.getByTestId('today')).toHaveTextContent('Hôm nay');
    expect(localStorage.getItem('xe.language')).toBe('vi');
    expect(document.documentElement.lang).toBe('vi');
  });

  it('falls back to Vietnamese when the browser language is unsupported', () => {
    localStorage.clear();
    Object.defineProperty(navigator, 'languages', {
      configurable: true,
      value: ['fr-FR'],
    });

    render(
      <LanguageProvider>
        <LanguageProbe />
      </LanguageProvider>,
    );

    expect(screen.getByTestId('language')).toHaveTextContent('vi');
    expect(screen.getByTestId('today')).toHaveTextContent('Hôm nay');
  });
});
