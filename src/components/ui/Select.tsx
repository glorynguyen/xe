import { forwardRef, type SelectHTMLAttributes } from 'react';
import './Select.css';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {}

const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { children, className = '', ...props },
  ref,
) {
  const classes = ['ui-select', className].filter(Boolean).join(' ');

  return (
    <select {...props} ref={ref} className={classes}>
      {children}
    </select>
  );
});

export default Select;
