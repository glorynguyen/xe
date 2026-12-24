import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Button from './Button';

describe('Button', () => {
  it('renders children and defaults to a primary button', () => {
    render(<Button>Save changes</Button>);

    expect(screen.getByRole('button', { name: 'Save changes' })).toHaveClass(
      'ui-button--primary',
    );
  });

  it('supports variants and sizes', () => {
    render(
      <Button variant="secondary" size="sm">
        Cancel
      </Button>,
    );

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass(
      'ui-button--secondary',
      'ui-button--sm',
    );
  });

  it('uses the requested button type', () => {
    render(<Button type="submit">Submit</Button>);

    expect(screen.getByRole('button', { name: 'Submit' })).toHaveAttribute('type', 'submit');
  });

  it('prevents interaction and exposes busy state while loading', () => {
    render(<Button loading>Saving</Button>);

    const button = screen.getByRole('button', { name: 'Saving' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

  it('calls the click handler', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Continue</Button>);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
