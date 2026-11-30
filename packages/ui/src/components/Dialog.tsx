/**
 * Dialog — Blueprint 7.7 & modern-web-guidance native <dialog> rules:
 * - Uses native <dialog> opened via showModal() for browser top-layer, inert background,
 *   focus containment, and Escape handling (with jsdom fallback for unit tests).
 * - Omits redundant role="dialog" / aria-modal; uses <h1> for the modal's main heading.
 * - Cancel on inline-start (autofocused when destructive), primary/destructive on inline-end.
 */
import { useEffect, useId, useRef, type JSX, type ReactNode } from "react";
import { Button } from "./Button.js";

export interface DialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  readonly children?: ReactNode;
  readonly cancelLabel?: string;
  readonly confirmLabel?: string;
  readonly confirmShortcut?: string;
  readonly confirmDisabled?: boolean;
  readonly destructive?: boolean;
  readonly hideFooter?: boolean;
  readonly wide?: boolean;
  readonly onClose: () => void;
  readonly onConfirm?: () => void;
}

export function Dialog({
  open,
  title,
  description,
  children,
  cancelLabel = "Cancel",
  confirmLabel,
  confirmShortcut,
  confirmDisabled = false,
  destructive = false,
  hideFooter = false,
  wide = false,
  onClose,
  onConfirm,
}: DialogProps): JSX.Element | null {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const el = dialogRef.current;
    if (!open || !el) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (typeof el.showModal === "function") {
      if (!el.open) {
        el.showModal();
      }
    } else {
      el.setAttribute("open", "");
    }

    function handleCancel(event: Event): void {
      event.preventDefault();
      onCloseRef.current();
    }

    function handleFallbackEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    }

    el.addEventListener("cancel", handleCancel);
    // jsdom lacks native showModal Escape -> cancel dispatch, so bind Escape only when showModal is absent
    const useFallbackEscape = typeof el.showModal !== "function";
    if (useFallbackEscape) {
      window.addEventListener("keydown", handleFallbackEscape);
    }

    return () => {
      el.removeEventListener("cancel", handleCancel);
      if (useFallbackEscape) {
        window.removeEventListener("keydown", handleFallbackEscape);
      }
      if (typeof el.close === "function" && el.open) {
        el.close();
      } else {
        el.removeAttribute("open");
      }
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className={wide ? "mp-dialog mp-dialog-wide" : "mp-dialog"}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
    >
      <h1 id={titleId} className="mp-dialog-title">
        {title}
      </h1>
      {description ? (
        <p id={descId} className="mp-dialog-desc">
          {description}
        </p>
      ) : null}
      {children}
      {!hideFooter ? (
        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" autoFocus={destructive} onClick={onClose}>
            {cancelLabel}
          </Button>
          {confirmLabel && onConfirm ? (
            <Button
              variant={destructive ? "destructive" : "primary"}
              {...(confirmShortcut ? { shortcut: confirmShortcut } : {})}
              disabled={confirmDisabled}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
