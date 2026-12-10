import { useId } from 'react';
import { INPUT_CLS, LABEL_CLS } from './settingsApi';
import FieldHint from '../FieldHint';

// Labelled input / textarea / select with the label wired to the control,
// the hint as its description and the error announced.
export function TextField({ label, hint, error, as = 'input', className = '', containerClassName = '', children, ...props }) {
  const id = useId();
  const Control = as;
  const describedBy = [hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={containerClassName}>
      <label htmlFor={id} className={LABEL_CLS}>{label}</label>
      <Control
        id={id}
        {...(as === 'input' ? { type: 'text' } : {})}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        className={`${INPUT_CLS} ${className}`}
        {...props}
      >
        {children}
      </Control>
      <FieldHint id={`${id}-hint`} className="mt-1.5">{hint}</FieldHint>
      {error && <FieldHint id={`${id}-err`} role="alert" tone="error" className="mt-1.5">{error}</FieldHint>}
    </div>
  );
}

// Section wrapper: a real fieldset with a visible legend.
export function Group({ legend, hint, children, className = '' }) {
  return (
    <fieldset className={`min-w-0 ${className}`}>
      <legend className="text-sm font-semibold text-ink pb-2 mb-4 border-b border-hairline w-full">{legend}</legend>
      {hint && <p className="text-sm text-ink-2 -mt-2 mb-4">{hint}</p>}
      {children}
    </fieldset>
  );
}
