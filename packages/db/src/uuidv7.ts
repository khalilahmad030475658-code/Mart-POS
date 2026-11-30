/**
 * Module invariants (Blueprint 5.1 & AGENTS.md Rules 5, 8):
 * - Generates RFC 9562 time-ordered UUIDv7 identifiers using the injected Clock service only.
 * - Zero direct Date.now() / new Date() calls; monotonic counter prevents collisions within 1 ms.
 */
import { randomBytes } from "node:crypto";
import type { Clock } from "@mart-pos/domain";

let lastTimestampMs = -1;
let lastCounter = 0;

export function generateUuidV7(clock: Clock): string {
  const nowMs = clock.nowEpochMs();
  let randA: number;

  if (nowMs === lastTimestampMs) {
    lastCounter = (lastCounter + 1) & 0x0fff;
    randA = lastCounter;
  } else {
    lastTimestampMs = nowMs;
    const seed = randomBytes(2);
    lastCounter = (((seed[0] ?? 0) << 8) | (seed[1] ?? 0)) & 0x0fff;
    randA = lastCounter;
  }

  const bytes = randomBytes(16);
  // 48-bit big-endian Unix epoch ms
  const tsBig = BigInt(nowMs);
  bytes[0] = Number((tsBig >> 40n) & 0xffn);
  bytes[1] = Number((tsBig >> 32n) & 0xffn);
  bytes[2] = Number((tsBig >> 24n) & 0xffn);
  bytes[3] = Number((tsBig >> 16n) & 0xffn);
  bytes[4] = Number((tsBig >> 8n) & 0xffn);
  bytes[5] = Number(tsBig & 0xffn);

  // Version 7 (0111) + 12-bit monotonic rand_a
  bytes[6] = 0x70 | ((randA >> 8) & 0x0f);
  bytes[7] = randA & 0xff;

  // Variant RFC 4122/9562 (10xx)
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
