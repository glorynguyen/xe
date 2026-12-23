import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import About from './About';

describe('About', () => {
  it('shows the application version and build metadata', () => {
    render(<About />);

    expect(screen.getByTestId('app-version')).toHaveTextContent('0.0.0-test');
    expect(screen.getByTestId('app-commit')).toHaveTextContent('test');
    expect(screen.getByTestId('app-build-time')).not.toHaveTextContent('Unavailable');
  });
});
