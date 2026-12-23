import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import About from './About';

describe('About', () => {
  it('shows the application version and build metadata', () => {
    vi.stubGlobal('__APP_VERSION__', '1.2.3');
    vi.stubGlobal('__APP_COMMIT__', 'abc1234');
    vi.stubGlobal('__APP_BUILD_TIME__', '2026-12-23T10:00:00.000Z');

    render(<About />);

    expect(screen.getByTestId('app-version')).toHaveTextContent('1.2.3');
    expect(screen.getByTestId('app-commit')).toHaveTextContent('abc1234');
    expect(screen.getByTestId('app-build-time')).not.toHaveTextContent('Unavailable');

    vi.unstubAllGlobals();
  });

  it('uses readable fallbacks when build metadata is unavailable', () => {
    vi.stubGlobal('__APP_VERSION__', '0.0.0-development');
    vi.stubGlobal('__APP_COMMIT__', 'unknown');
    vi.stubGlobal('__APP_BUILD_TIME__', 'invalid-date');

    render(<About />);

    expect(screen.getByTestId('app-version')).toHaveTextContent('0.0.0-development');
    expect(screen.getByTestId('app-commit')).toHaveTextContent('unknown');
    expect(screen.getByTestId('app-build-time')).toHaveTextContent('Unavailable');

    vi.unstubAllGlobals();
  });
});
