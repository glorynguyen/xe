import type { ReactNode } from 'react';
import './SegmentedControl.css';

export interface SegmentedControlOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps {
  /** Accessible name for the group of mutually exclusive actions. */
  'aria-label': string;
  options: readonly SegmentedControlOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
}

/** Compact single-selection control built from native, keyboard-operable buttons. */
export default function SegmentedControl({
  'aria-label': ariaLabel,
  options,
  value,
  onChange,
  className = '',
  disabled = false,
}: SegmentedControlProps) {
  return (
    <div
      className={['ui-segmented-control', className].filter(Boolean).join(' ')}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="ui-segmented-control__option"
          aria-pressed={value === option.value}
          disabled={disabled || option.disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
