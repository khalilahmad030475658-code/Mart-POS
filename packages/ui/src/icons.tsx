/**
 * Minimal 1.5px-stroke outline icons (16px default, Blueprint 7.4).
 * Never stand alone for critical actions; always paired with text.
 */
import type { JSX } from "react";

interface IconProps {
  readonly size?: 16 | 20;
}

function SvgBase({
  size = 16,
  children,
}: IconProps & { readonly children: JSX.Element | JSX.Element[] }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function IconCheckCircle(props: IconProps): JSX.Element {
  return (
    <SvgBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 12l2 2 4-4" />
    </SvgBase>
  );
}

export function IconWifiOff(props: IconProps): JSX.Element {
  return (
    <SvgBase {...props}>
      <path d="M3 3l18 18" />
      <path d="M8.5 16.5a5 5 0 0 1 7 0" />
      <path d="M5 12.8a10 10 0 0 1 5.2-2.6" />
      <path d="M12 20h.01" />
    </SvgBase>
  );
}

export function IconRefresh(props: IconProps): JSX.Element {
  return (
    <SvgBase {...props}>
      <path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4" />
      <path d="M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" />
    </SvgBase>
  );
}

export function IconClock(props: IconProps): JSX.Element {
  return (
    <SvgBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </SvgBase>
  );
}

export function IconAlertTriangle(props: IconProps): JSX.Element {
  return (
    <SvgBase {...props}>
      <path d="M12 3L2 20h20L12 3z" />
      <path d="M12 9v5" />
      <path d="M12 17h.01" />
    </SvgBase>
  );
}

export function IconXCircle(props: IconProps): JSX.Element {
  return (
    <SvgBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M15 9l-6 6M9 9l6 6" />
    </SvgBase>
  );
}

export function IconLock(props: IconProps): JSX.Element {
  return (
    <SvgBase {...props}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </SvgBase>
  );
}

export function IconInfoCircle(props: IconProps): JSX.Element {
  return (
    <SvgBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </SvgBase>
  );
}
