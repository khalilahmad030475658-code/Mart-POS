/**
 * Banner — Blueprint 7.7 error & status rules:
 * - Inline actionable banner saying what happened and what to do (no exclamation marks).
 * - Optional Copy details button for support bundles; never exposes stack traces.
 */
import type { JSX } from "react";
import { IconAlertTriangle, IconCheckCircle, IconInfoCircle, IconXCircle } from "../icons.js";
import { Button } from "./Button.js";

export type BannerTone = "info" | "success" | "warning" | "danger";

export interface BannerProps {
  readonly tone: BannerTone;
  readonly title: string;
  readonly actionText?: string;
  readonly details?: string;
  readonly copyLabel?: string;
  readonly onCopyDetails?: (details: string) => void;
}

function BannerIcon({ tone }: { readonly tone: BannerTone }): JSX.Element {
  if (tone === "success") return <IconCheckCircle size={20} />;
  if (tone === "warning") return <IconAlertTriangle size={20} />;
  if (tone === "danger") return <IconXCircle size={20} />;
  return <IconInfoCircle size={20} />;
}

export function Banner({
  tone,
  title,
  actionText,
  details,
  copyLabel = "Copy details",
  onCopyDetails,
}: BannerProps): JSX.Element {
  const role = tone === "danger" ? "alert" : "status";
  return (
    <div className="mp-banner" data-tone={tone} role={role}>
      <div className="mp-banner-lead">
        <span className="mp-banner-icon" data-tone={tone}>
          <BannerIcon tone={tone} />
        </span>
        <div>
          <p className="mp-banner-title">{title}</p>
          {actionText ? <p className="mp-banner-body">{actionText}</p> : null}
        </div>
      </div>
      {details && onCopyDetails ? (
        <Button variant="secondary" onClick={() => onCopyDetails(details)}>
          {copyLabel}
        </Button>
      ) : null}
    </div>
  );
}
