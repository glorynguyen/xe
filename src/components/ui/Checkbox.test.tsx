import { createRef, type ChangeEvent } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Checkbox from './Checkbox';

describe('Checkbox', () => {
  it('renders a native checkbox with its accessible label', () => {
    render(<Checkbox aria-label="Include vehicles" defaultChecked />);

    expect(screen.getByRole('checkbox', { name: 'Include vehicles' })).toBeChecked();
  });

  it('forwards refs and native input attributes', () => {
    const ref = createRef<HTMLInputElement>();
    render(<Checkbox ref={ref} aria-label="Required choice" required />);

    expect(ref.current).toBe(screen.getByRole('checkbox', { name: 'Required choice' }));
    expect(ref.current).toBeRequired();
    expect(ref.current).toHaveAttribute('type', 'checkbox');
  });

  it('supports controlled changes and custom classes', () => {
    const onChange = vi.fn((event: ChangeEvent<HTMLInputElement>) => event.currentTarget.checked);
    render(
      <Checkbox
        aria-label="Export records"
        className="custom-checkbox"
        checked={false}
        onChange={onChange}
      />,
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Export records' });
    expect(checkbox).toHaveClass('ui-checkbox', 'custom-checkbox');
    fireEvent.click(checkbox);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveReturnedWith(true);
  });

  it('preserves disabled and invalid states', () => {
    render(<Checkbox aria-label="Unavailable" disabled aria-invalid="true" />);

    const checkbox = screen.getByRole('checkbox', { name: 'Unavailable' });
    expect(checkbox).toBeDisabled();
    expect(checkbox).toHaveAttribute('aria-invalid', 'true');
  });
});
