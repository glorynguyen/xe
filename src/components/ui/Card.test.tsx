import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Card from './Card';

describe('Card', () => {
  it('renders content with the default surface styles', () => {
    render(<Card>Vehicle summary</Card>);

    expect(screen.getByText('Vehicle summary')).toHaveClass('ui-card');
    expect(screen.getByText('Vehicle summary')).toHaveClass('ui-card--padding-md');
  });

  it('supports semantic elements and custom classes', () => {
    render(
      <Card as="article" padding="lg" className="dashboard-stat">
        Total vehicles
      </Card>,
    );

    const card = screen.getByRole('article');
    expect(card).toHaveClass('ui-card--padding-lg', 'dashboard-stat');
  });

  it('does not enable hover interaction unless requested', () => {
    render(<Card>Static content</Card>);

    expect(screen.getByText('Static content')).not.toHaveClass('ui-card--interactive');
  });
});
