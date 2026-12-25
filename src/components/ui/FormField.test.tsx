import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import FormField from './FormField';

describe('FormField', () => {
  it('connects the label to its control and exposes hint text', () => {
    render(
      <FormField id="email" label="Email address" hint="We only use this for follow-up">
        <input type="email" />
      </FormField>,
    );

    expect(screen.getByLabelText('Email address')).toHaveAttribute('id', 'email');
    expect(screen.getByRole('textbox')).toHaveAccessibleDescription('We only use this for follow-up');
    expect(screen.queryByText('*')).not.toBeInTheDocument();
  });

  it('forwards wrapper required semantics to the control and label', () => {
    render(
      <FormField id="name" label="Name" required error="Name is required">
        <input />
      </FormField>,
    );

    expect(screen.getByRole('textbox')).toBeRequired();
    expect(screen.getByText('*')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('textbox')).toHaveAccessibleDescription('Name is required');
  });

  it('shows the required marker when the child control is natively required', () => {
    render(
      <FormField id="expiry-date" label="Expiry date">
        <input type="date" required />
      </FormField>,
    );

    expect(screen.getByLabelText(/^Expiry date/)).toBeRequired();
    expect(screen.getByText('*')).toBeInTheDocument();
  });

  it('preserves existing descriptions and combines hint and error associations', () => {
    render(
      <FormField id="vehicle" label="Vehicle" hint="Choose one" error="Vehicle is unavailable">
        <select aria-describedby="external-help" aria-invalid="false">
          <option>Car</option>
        </select>
      </FormField>,
    );

    expect(screen.getByRole('combobox')).toHaveAttribute(
      'aria-describedby',
      'external-help vehicle-hint vehicle-error',
    );
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Vehicle is unavailable');
  });
});
