/**
 * Button — Blueprint 7.7 component rules:
 * - One primary button per view; verb label; optional inline keyboard shortcut hint.
 * - Destructive variant reserved for confirmations; radius 6px; visible 2px focus ring.
 */
import type { ButtonHTMLAttributes, JSX, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "destructive";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly shortcut?: string;
  readonly children: ReactNode;
}

export function Button({
  variant = "secondary",
  shortcut,
  type = "button",
  className,
  children,
  ...rest
}: ButtonProps): JSX.Element {
  const classes = className ? `mp-btn ${className}` : "mp-btn";
  return (
    <button type={type} className={classes} data-variant={variant} {...rest}>
      <span>{children}</span>
      {shortcut ? (
        <kbd className="mp-btn-shortcut" dir="ltr">
          {shortcut}
        </kbd>
      ) : null}
    </button>
  );
}
