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
  });

  it('marks invalid controls and associates the error message', () => {
    render(
      <FormField id="name" label="Name" required error="Name is required">
        <input />
      </FormField>,
    );

    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('textbox')).toBeRequired();
    expect(screen.getByRole('textbox')).toHaveAccessibleDescription('Name is required');
    expect(screen.getByText('*')).toBeInTheDocument();
  });

  it('preserves an existing aria-describedby value', () => {
    render(
      <FormField id="vehicle" label="Vehicle" hint="Choose one">
        <select aria-describedby="external-help"><option>Car</option></select>
      </FormField>,
    );

    expect(screen.getByRole('combobox')).toHaveAttribute(
      'aria-describedby',
      'external-help vehicle-hint',
    );
  });
});
