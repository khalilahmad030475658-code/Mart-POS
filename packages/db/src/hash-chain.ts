/**
 * Module invariants (Blueprint 3.3.5):
 * - Each terminal maintains a SHA-256 hash chain over finalized documents:
 *   hash = SHA-256(previous_hash + "|" + canonical_json(document)).
 * - Canonical JSON sorts object keys deterministically and serializes bigint as decimal string.
 */
import { createHash } from "node:crypto";

export const GENESIS_HASH = "GENESIS";

export interface HashChainEntry {
  readonly prevHash: string;
  readonly hash: string;
  readonly payload: unknown;
}

export interface HashChainVerification {
  readonly valid: boolean;
  readonly brokenAtIndex: number | null;
  readonly reason: string | null;
}

export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "bigint") {
    return JSON.stringify(value.toString(10));
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    const body = entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",");
    return `{${body}}`;
  }
  return JSON.stringify(String(value));
}

export function computeDocumentHash(prevHash: string, payload: unknown): string {
  return createHash("sha256")
    .update(`${prevHash}|${canonicalJson(payload)}`, "utf8")
    .digest("hex");
}

export function verifyHashChain(entries: readonly HashChainEntry[]): HashChainVerification {
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    if (entry.prevHash !== expectedPrev) {
      return {
        valid: false,
        brokenAtIndex: i,
        reason: `Expected prevHash ${expectedPrev} at index ${i}, found ${entry.prevHash}.`,
      };
    }
    const recomputed = computeDocumentHash(entry.prevHash, entry.payload);
    if (recomputed !== entry.hash) {
      return {
        valid: false,
        brokenAtIndex: i,
        reason: `Hash mismatch at index ${i}.`,
      };
    }
    expectedPrev = entry.hash;
  }
  return { valid: true, brokenAtIndex: null, reason: null };
}
