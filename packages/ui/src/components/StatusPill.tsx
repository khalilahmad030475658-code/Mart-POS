/**
 * StatusPill — Blueprint 7.5 & 7.7 component rules:
 * - Fixed vocabulary: Online, Offline, Syncing, Pending, Confirmed, Failed, Locked.
 * - Always renders icon + text + semantic token (never color alone).
 * - Renders as a native <button> when interactive (onClick provided).
 */
import type { JSX } from "react";
import {
  IconCheckCircle,
  IconClock,
  IconLock,
  IconRefresh,
  IconWifiOff,
  IconXCircle,
} from "../icons.js";

export type StatusVocabulary =
  "Online" | "Offline" | "Syncing" | "Pending" | "Confirmed" | "Failed" | "Locked";

export interface StatusPillProps {
  readonly status: StatusVocabulary;
  readonly label?: string;
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
}

const STATUS_META: Readonly<
  Record<
    StatusVocabulary,
    { readonly tone: "success" | "warning" | "danger" | "info"; readonly icon: () => JSX.Element }
  >
> = {
  Online: { tone: "success", icon: () => <IconCheckCircle size={16} /> },
  Confirmed: { tone: "success", icon: () => <IconCheckCircle size={16} /> },
  Syncing: { tone: "info", icon: () => <IconRefresh size={16} /> },
  Pending: { tone: "warning", icon: () => <IconClock size={16} /> },
  Offline: { tone: "warning", icon: () => <IconWifiOff size={16} /> },
  Failed: { tone: "danger", icon: () => <IconXCircle size={16} /> },
  Locked: { tone: "danger", icon: () => <IconLock size={16} /> },
};

export function StatusPill({ status, label, onClick, ariaLabel }: StatusPillProps): JSX.Element {
  const meta = STATUS_META[status];
  if (onClick) {
    return (
      <button
        type="button"
        className="mp-pill mp-pill-interactive"
        data-status={status}
        data-tone={meta.tone}
        aria-label={ariaLabel}
        onClick={onClick}
      >
        {meta.icon()}
        <span>{label ?? status}</span>
      </button>
    );
  }
  return (
    <span className="mp-pill" data-status={status} data-tone={meta.tone}>
      {meta.icon()}
      <span>{label ?? status}</span>
    </span>
  );
}
