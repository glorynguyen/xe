import type { AriaRole, HTMLAttributes } from 'react';
import './Alert.css';

export type AlertVariant = 'error' | 'success' | 'warning' | 'info';

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, 'role'> {
  variant?: AlertVariant;
  role?: AriaRole;
}

const DEFAULT_ROLES: Record<AlertVariant, AriaRole> = {
  error: 'alert',
  success: 'status',
  warning: 'status',
  info: 'status',
};

export default function Alert({
  variant = 'info',
  role,
  className,
  children,
  ...props
}: AlertProps) {
  const classes = ['ui-alert', `ui-alert--${variant}`, className].filter(Boolean).join(' ');

  return (
    <div {...props} className={classes} role={role ?? DEFAULT_ROLES[variant]}>
      {children}
    </div>
  );
}
