import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Badge from './Badge';

describe('Badge', () => {
  it('defaults to a neutral medium badge', () => {
    render(<Badge>In stock</Badge>);

    const badge = screen.getByText('In stock');
    expect(badge.tagName).toBe('SPAN');
    expect(badge).toHaveClass('ui-badge', 'ui-badge--neutral', 'ui-badge--md');
  });

  it.each(['success', 'warning', 'danger', 'info', 'neutral'] as const)(
    'applies the %s semantic variant',
    (variant) => {
      render(<Badge variant={variant}>Status</Badge>);
      expect(screen.getByText('Status')).toHaveClass('ui-badge', `ui-badge--${variant}`);
    },
  );

  it('supports compact sizing, custom classes, and native span attributes', () => {
    render(
      <Badge size="sm" className="warranty-badge" aria-label="Warranty active" data-testid="badge">
        Active
      </Badge>,
    );

    const badge = screen.getByTestId('badge');
    expect(badge).toHaveClass('ui-badge--sm', 'warranty-badge');
    expect(badge).toHaveAttribute('aria-label', 'Warranty active');
  });
});
