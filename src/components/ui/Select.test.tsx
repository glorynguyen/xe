import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Select from './Select';

describe('Select', () => {
  it('renders native options and preserves select semantics', () => {
    render(
      <Select aria-label="Vehicle">
        <option value="car">Car</option>
        <option value="motorcycle">Motorcycle</option>
      </Select>,
    );

    expect(screen.getByRole('combobox', { name: 'Vehicle' })).toHaveValue('car');
    expect(screen.getByRole('option', { name: 'Motorcycle' })).toHaveValue('motorcycle');
  });

  it('forwards the ref and native attributes', () => {
    const ref = createRef<HTMLSelectElement>();
    render(
      <Select ref={ref} aria-label="Language" required>
        <option value="en">English</option>
      </Select>,
    );

    expect(ref.current).toBe(screen.getByRole('combobox', { name: 'Language' }));
    expect(ref.current).toBeRequired();
  });

  it('supports controlled changes and custom classes', () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Filter" className="custom-select" defaultValue="all" onChange={onChange}>
        <option value="all">All</option>
        <option value="car">Car</option>
      </Select>,
    );

    const select = screen.getByRole('combobox', { name: 'Filter' });
    expect(select).toHaveClass('ui-select', 'custom-select');
    fireEvent.change(select, { target: { value: 'car' } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(select).toHaveValue('car');
  });

  it('preserves disabled and invalid states', () => {
    render(
      <Select aria-label="Disabled select" disabled aria-invalid="true">
        <option>Unavailable</option>
      </Select>,
    );

    const select = screen.getByRole('combobox', { name: 'Disabled select' });
    expect(select).toBeDisabled();
    expect(select).toHaveAttribute('aria-invalid', 'true');
  });
});
