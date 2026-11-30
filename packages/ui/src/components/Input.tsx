/**
 * Input — Blueprint 7.7 & 7.8 component rules:
 * - Label above, hint below; error replaces hint in status.danger with icon + text.
 * - Select-all on focus for numeric fields; optional dir="ltr" for codes/barcodes/numbers.
 */
import type { FocusEvent, InputHTMLAttributes, JSX, Ref } from "react";
import { IconXCircle } from "../icons.js";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly error?: string;
  readonly numeric?: boolean;
  readonly ltr?: boolean;
  readonly inputRef?: Ref<HTMLInputElement>;
}

export function Input({
  id,
  label,
  hint,
  error,
  numeric = false,
  ltr = false,
  inputRef,
  className,
  onFocus,
  dir,
  ...rest
}: InputProps): JSX.Element {
  const helpId = `${id}-help`;
  const classes = className ? `mp-input ${className}` : "mp-input";
  const resolvedDir = dir ?? (ltr || numeric ? "ltr" : undefined);

  function handleFocus(event: FocusEvent<HTMLInputElement>): void {
    if (numeric) {
      event.currentTarget.select();
    }
    onFocus?.(event);
  }

  return (
    <div className="mp-field">
      <label className="mp-label" htmlFor={id}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        className={classes}
        data-numeric={numeric ? "true" : undefined}
        data-invalid={error ? "true" : undefined}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error || hint ? helpId : undefined}
        dir={resolvedDir}
        onFocus={handleFocus}
        {...rest}
      />
      {error ? (
        <div id={helpId} className="mp-error" role="alert">
          <IconXCircle size={16} />
          <span>{error}</span>
        </div>
      ) : hint ? (
        <div id={helpId} className="mp-hint">
          {hint}
        </div>
      ) : null}
    </div>
  );
}
