import { render, screen, act } from '@testing-library/react';
import { ThemeProvider } from './ThemeProvider';
import { ThemeContext } from './ThemeContext';
import { useContext } from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

function TestConsumer() {
  const context = useContext(ThemeContext);
  return (
    <div>
      <span data-testid="theme">{context?.theme}</span>
      <button onClick={() => context?.setTheme('dark')}>Set Dark</button>
      <button onClick={() => context?.setTheme('light')}>Set Light</button>
      <button onClick={() => context?.setTheme('system')}>Set System</button>
    </div>
  );
}

describe('ThemeProvider', () => {
  let matchMediaMock: {
    matches: boolean;
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('theme-light', 'theme-dark');

    matchMediaMock = {
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    window.matchMedia = vi.fn(() => matchMediaMock as unknown as MediaQueryList);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('provides default theme as system', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('theme').textContent).toBe('system');
  });

  test('reads theme from localStorage', () => {
    localStorage.setItem('theme', 'dark');
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('theme').textContent).toBe('dark');
  });

  test('sets dark theme class on document', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    act(() => {
      screen.getByText('Set Dark').click();
    });

    expect(document.documentElement.classList.contains('theme-dark')).toBe(true);
    expect(document.documentElement.classList.contains('theme-light')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  test('sets light theme class on document', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    act(() => {
      screen.getByText('Set Light').click();
    });

    expect(document.documentElement.classList.contains('theme-light')).toBe(true);
    expect(document.documentElement.classList.contains('theme-dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('saves theme to localStorage', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    act(() => {
      screen.getByText('Set Dark').click();
    });

    expect(localStorage.getItem('theme')).toBe('dark');
  });

  test('applies system theme (light) when system preference is light', () => {
    matchMediaMock.matches = false; // prefers-color-scheme: dark = false => light
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    expect(document.documentElement.classList.contains('theme-light')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('applies system theme (dark) when system preference is dark', () => {
    matchMediaMock.matches = true; // prefers-color-scheme: dark = true
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    expect(document.documentElement.classList.contains('theme-dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  test('updates native control color scheme when system preference changes', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    const changeHandler = matchMediaMock.addEventListener.mock.calls[0][1] as (event: MediaQueryListEvent) => void;
    act(() => changeHandler({ matches: true } as MediaQueryListEvent));
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.documentElement.classList.contains('theme-dark')).toBe(true);

    act(() => changeHandler({ matches: false } as MediaQueryListEvent));
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.documentElement.classList.contains('theme-light')).toBe(true);
  });

  test('listens for system theme changes when theme is system', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    expect(matchMediaMock.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });

  test('removes theme classes when switching themes', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    act(() => {
      screen.getByText('Set Dark').click();
    });
    expect(document.documentElement.classList.contains('theme-dark')).toBe(true);

    act(() => {
      screen.getByText('Set Light').click();
    });
    expect(document.documentElement.classList.contains('theme-dark')).toBe(false);
    expect(document.documentElement.classList.contains('theme-light')).toBe(true);
  });

  test('cleans up media query listener on theme change away from system', () => {
    render(
      <ThemeProvider>
        <TestConsumer />
      </ThemeProvider>,
    );

    // When system theme is active, it sets up a listener
    expect(matchMediaMock.addEventListener).toHaveBeenCalled();

    // Switching to dark should clean up
    act(() => {
      screen.getByText('Set Dark').click();
    });

    expect(matchMediaMock.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });
});
