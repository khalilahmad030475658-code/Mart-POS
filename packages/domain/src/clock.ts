/**
 * Module invariants:
 * - This is the ONLY module permitted to access Date / Date.now() (AGENTS.md rule 5).
 * - All stored timestamps are UTC; business dates are formatted strictly in Asia/Karachi.
 */
import { DomainError } from "./errors.js";

export const BUSINESS_TIMEZONE = "Asia/Karachi";

export interface Clock {
  nowEpochMs(): number;
  nowUtcIso(): string;
  todayBusinessDate(): string;
}

const KARACHI_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function formatBusinessDate(epochMs: number): string {
  const parts = KARACHI_DATE_FORMATTER.formatToParts(new Date(epochMs));
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  if (!year || !month || !day) {
    throw new DomainError(
      "CLOCK_FORMAT_ERROR",
      "Unable to format business date in Asia/Karachi timezone.",
    );
  }
  return `${year}-${month}-${day}`;
}

function parseInstantMs(input: string | number): number {
  const ms = typeof input === "number" ? input : Date.parse(input);
  if (!Number.isFinite(ms)) {
    throw new DomainError("INVALID_CLOCK_INSTANT", "Clock instant must be a valid UTC timestamp.");
  }
  return Math.trunc(ms);
}

export class SystemClock implements Clock {
  public nowEpochMs(): number {
    return Date.now();
  }

  public nowUtcIso(): string {
    return new Date(this.nowEpochMs()).toISOString();
  }

  public todayBusinessDate(): string {
    return formatBusinessDate(this.nowEpochMs());
  }
}

export class FakeClock implements Clock {
  private currentMs: number;

  public constructor(initialUtc: string | number) {
    this.currentMs = parseInstantMs(initialUtc);
  }

  public nowEpochMs(): number {
    return this.currentMs;
  }

  public nowUtcIso(): string {
    return new Date(this.currentMs).toISOString();
  }

  public todayBusinessDate(): string {
    return formatBusinessDate(this.currentMs);
  }

  public set(nextUtc: string | number): void {
    this.currentMs = parseInstantMs(nextUtc);
  }

  public advanceMs(deltaMs: number): void {
    if (!Number.isSafeInteger(deltaMs)) {
      throw new DomainError("INVALID_CLOCK_DELTA", "Clock advance delta must be a safe integer.");
    }
    this.currentMs += deltaMs;
  }

  public advanceMinutes(minutes: number): void {
    this.advanceMs(minutes * 60_000);
  }

  public advanceDays(days: number): void {
    this.advanceMs(days * 86_400_000);
  }
}
