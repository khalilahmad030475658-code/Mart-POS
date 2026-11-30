/**
 * Dialog — Blueprint 7.7 component rules:
 * - Rare interruptions only; title states the decision.
 * - Cancel on inline-start, primary/destructive action on inline-end; Escape closes cleanly.
 */
import { useEffect, useId, type JSX, type ReactNode } from "react";
import { Button } from "./Button.js";

export interface DialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  readonly children?: ReactNode;
  readonly cancelLabel?: string;
  readonly confirmLabel: string;
  readonly destructive?: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}

export function Dialog({
  open,
  title,
  description,
  children,
  cancelLabel = "Cancel",
  confirmLabel,
  destructive = false,
  onClose,
  onConfirm,
}: DialogProps): JSX.Element | null {
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="mp-dialog-backdrop" onClick={onClose}>
      <div
        className="mp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="mp-dialog-title">
          {title}
        </h2>
        {description ? (
          <p id={descId} className="mp-dialog-desc">
            {description}
          </p>
        ) : null}
        {children}
        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button variant={destructive ? "destructive" : "primary"} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
