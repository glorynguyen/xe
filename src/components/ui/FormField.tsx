import { cloneElement, type AriaAttributes, type ReactElement } from 'react';
import './FormField.css';

interface FormControlProps extends Pick<AriaAttributes, 'aria-describedby' | 'aria-invalid'> {
  id?: string;
  required?: boolean;
}

export interface FormFieldProps {
  id: string;
  label: string;
  children: ReactElement<FormControlProps>;
  hint?: string;
  error?: string;
  required?: boolean;
  className?: string;
}

export default function FormField({
  id,
  label,
  children,
  hint,
  error,
  required = false,
  className = '',
}: FormFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [children.props['aria-describedby'], hintId, errorId]
    .filter(Boolean)
    .join(' ') || undefined;
  const isRequired = required || Boolean(children.props.required);

  const control = cloneElement(children, {
    id,
    'aria-describedby': describedBy,
    'aria-invalid': error ? true : children.props['aria-invalid'],
    required: isRequired || undefined,
  });

  return (
    <div className={['ui-form-field', className].filter(Boolean).join(' ')}>
      <label className="ui-form-field__label" htmlFor={id}>
        <span>{label}</span>
        {isRequired && <span className="ui-form-field__required" aria-hidden="true"> *</span>}
      </label>
      {control}
      {hint && <p className="ui-form-field__hint" id={hintId}>{hint}</p>}
      {error && <p className="ui-form-field__error" id={errorId} role="alert">{error}</p>}
    </div>
  );
}
