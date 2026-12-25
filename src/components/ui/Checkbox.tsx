import { forwardRef, type InputHTMLAttributes } from 'react';
import './Checkbox.css';

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>;

const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { className = '', ...props },
  ref,
) {
  const classes = ['ui-checkbox', className].filter(Boolean).join(' ');

  return <input {...props} ref={ref} type="checkbox" className={classes} />;
});

export default Checkbox;
