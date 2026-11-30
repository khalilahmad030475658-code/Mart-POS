/**
 * Pure integer string helpers for parsing and displaying rupee inputs in UI forms.
 * Zero float or Number arithmetic (AGENTS.md Rule 1).
 */
import { DomainError } from "@mart-pos/domain";

export function parseRupeesToPaisa(raw: string): bigint {
  const trimmed = raw.trim().replaceAll(",", "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    throw new DomainError("INVALID_RUPEES_INPUT", "Enter a valid non-negative rupee amount.");
  }
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  const whole = BigInt(wholePart);
  const minor = BigInt(fracPart.padEnd(2, "0"));
  return whole * 100n + minor;
}

export function paisaToRupeesInput(paisa: bigint): string {
  const negative = paisa < 0n;
  const abs = negative ? -paisa : paisa;
  const whole = abs / 100n;
  const minor = abs % 100n;
  const prefix = negative ? "-" : "";
  return `${prefix}${whole.toString(10)}.${minor.toString(10).padStart(2, "0")}`;
}
