import type { HTMLAttributes } from 'react';
import './Card.css';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'article' | 'section' | 'div';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  interactive?: boolean;
}

export default function Card({
  as: Element = 'div',
  children,
  className = '',
  interactive = false,
  padding = 'md',
  ...props
}: CardProps) {
  const classes = [
    'ui-card',
    `ui-card--padding-${padding}`,
    interactive ? 'ui-card--interactive' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Element {...props} className={classes}>
      {children}
    </Element>
  );
}
