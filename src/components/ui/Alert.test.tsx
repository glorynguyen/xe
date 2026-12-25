import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Alert from './Alert';

describe('Alert', () => {
  it('defaults to an informational status message', () => {
    render(<Alert>Heads up</Alert>);

    const alert = screen.getByRole('status');
    expect(alert).toHaveTextContent('Heads up');
    expect(alert).toHaveClass('ui-alert', 'ui-alert--info');
  });

  it.each([
    ['error', 'alert'],
    ['warning', 'status'],
    ['success', 'status'],
    ['info', 'status'],
  ] as const)('uses the %s variant with the %s live-region role', (variant, role) => {
    render(<Alert variant={variant}>Message for the user</Alert>);

    const alert = screen.getByRole(role);
    expect(alert).toHaveTextContent('Message for the user');
    expect(alert).toHaveClass('ui-alert', `ui-alert--${variant}`);
  });

  it('allows an explicit role and preserves native attributes and custom classes', () => {
    render(
      <Alert
        variant="warning"
        role="status"
        className="form-notice"
        data-testid="notice"
        aria-atomic="true"
      >
        Saved with a warning
      </Alert>,
    );

    const alert = screen.getByTestId('notice');
    expect(alert).toHaveAttribute('role', 'status');
    expect(alert).toHaveClass('ui-alert', 'ui-alert--warning', 'form-notice');
    expect(alert).toHaveAttribute('aria-atomic', 'true');
  });
});
