import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SegmentedControl from './SegmentedControl';

const options = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

describe('SegmentedControl', () => {
  it('renders a named group with exactly one pressed option', () => {
    render(
      <SegmentedControl aria-label="Theme" options={options} value="dark" onChange={vi.fn()} />,
    );

    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('reports the selected value without owning selection state', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl aria-label="Theme" options={options} value="light" onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'System' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('system');
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('supports custom classes and disabled options', () => {
    render(
      <SegmentedControl
        aria-label="Theme"
        className="custom-control"
        options={[...options, { value: 'auto', label: 'Auto', disabled: true }]}
        value="light"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('group', { name: 'Theme' })).toHaveClass(
      'ui-segmented-control',
      'custom-control',
    );
    expect(screen.getByRole('button', { name: 'Auto' })).toBeDisabled();
  });

  it('disables every option when the whole control is disabled', () => {
    render(
      <SegmentedControl
        aria-label="Theme"
        options={options}
        value="light"
        onChange={vi.fn()}
        disabled
      />,
    );

    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(screen.getAllByRole('button').every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });
});
