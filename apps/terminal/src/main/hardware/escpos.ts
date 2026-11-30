/**
 * ESC/POS command builder (Blueprint M13 & 7.10):
 * - GS v 0 monochrome raster output (supports Urdu, bilingual, logos, QR, Code 128 on any ESC/POS printer).
 * - Fast English-only ESC/POS text output (32 cols @ 58mm, 48 cols @ 80mm).
 * - Configurable RJ11 cash drawer kick pulse (ESC p m t1 t2).
 * - Configurable auto-cut (GS V).
 */
import type { MonochromeBitmap } from "./bitmap.js";
import type { PrinterProfileSpec } from "./printer-profiles.js";

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export const ESC_INIT = Uint8Array.from([ESC, 0x40]);

export function buildDrawerKickCommand(profile: PrinterProfileSpec): Uint8Array {
  return Uint8Array.from([
    ESC,
    0x70,
    profile.drawerPin,
    profile.drawerPulseOnUnits & 0xff,
    profile.drawerPulseOffUnits & 0xff,
  ]);
}

export function buildCutCommand(profile: PrinterProfileSpec): Uint8Array {
  // GS V m n (Function B: 66 = partial cut after feed, 65 = full cut after feed)
  const fn = profile.cutMode === "full" ? 65 : 66;
  return Uint8Array.from([GS, 0x56, fn, profile.feedLinesBeforeCut & 0xff]);
}

/**
 * Encodes a 1-bit MonochromeBitmap into ESC/POS GS v 0 raster chunks + feed + cut + optional drawer kick.
 */
export function buildEscPosRasterPayload(
  bitmap: MonochromeBitmap,
  profile: PrinterProfileSpec,
  options: {
    readonly openDrawer?: boolean;
    readonly cut?: boolean;
    readonly copies?: number;
  } = {},
): Uint8Array {
  const copies = Math.max(1, Math.min(5, options.copies ?? 1));
  const packed = bitmap.toPackedRasterBytes();
  const xL = packed.widthBytes & 0xff;
  const xH = (packed.widthBytes >>> 8) & 0xff;
  const maxChunk = Math.max(32, profile.rasterChunkMaxHeight);

  const chunks: Uint8Array[] = [];
  for (let copy = 0; copy < copies; copy += 1) {
    chunks.push(ESC_INIT);
    // Align center for raster bands
    chunks.push(Uint8Array.from([ESC, 0x61, 0x01]));

    for (let yStart = 0; yStart < packed.heightDots; yStart += maxChunk) {
      const sliceH = Math.min(maxChunk, packed.heightDots - yStart);
      const yL = sliceH & 0xff;
      const yH = (sliceH >>> 8) & 0xff;
      // GS v 0 m xL xH yL yH d1...dk (m = 0 normal)
      chunks.push(Uint8Array.from([GS, 0x76, 0x30, 0x00, xL, xH, yL, yH]));
      const startByte = yStart * packed.widthBytes;
      const endByte = (yStart + sliceH) * packed.widthBytes;
      chunks.push(packed.data.subarray(startByte, endByte));
    }

    chunks.push(Uint8Array.from([LF, LF, LF]));
    if (options.cut !== false) {
      chunks.push(buildCutCommand(profile));
    }
    if (options.openDrawer && copy === 0) {
      chunks.push(buildDrawerKickCommand(profile));
    }
  }

  return concatBytes(chunks);
}

export interface EscPosTextLine {
  readonly text: string;
  readonly align?: "left" | "center" | "right";
  readonly bold?: boolean;
  readonly doubleHeight?: boolean;
}

/**
 * Fast text-only ESC/POS builder for English receipts (Blueprint M13).
 */
export function buildEscPosTextPayload(
  lines: readonly EscPosTextLine[],
  profile: PrinterProfileSpec,
  options: {
    readonly barcodeCode128?: string | null;
    readonly qrData?: string | null;
    readonly openDrawer?: boolean;
    readonly cut?: boolean;
    readonly copies?: number;
  } = {},
): Uint8Array {
  const copies = Math.max(1, Math.min(5, options.copies ?? 1));
  const chunks: Uint8Array[] = [];

  for (let copy = 0; copy < copies; copy += 1) {
    chunks.push(ESC_INIT);

    for (const line of lines) {
      const alignByte = line.align === "center" ? 1 : line.align === "right" ? 2 : 0;
      chunks.push(Uint8Array.from([ESC, 0x61, alignByte]));
      chunks.push(Uint8Array.from([ESC, 0x45, line.bold ? 1 : 0]));
      chunks.push(Uint8Array.from([GS, 0x21, line.doubleHeight ? 0x01 : 0x00]));
      const ascii = line.text.replace(/[^\x20-\x7e]/g, " ");
      chunks.push(Buffer.from(`${ascii}\n`, "ascii"));
    }

    chunks.push(Uint8Array.from([ESC, 0x45, 0x00, GS, 0x21, 0x00]));

    if (options.qrData) {
      const qrBytes = Buffer.from(options.qrData, "utf8");
      const storeLen = qrBytes.length + 3;
      const pL = storeLen & 0xff;
      const pH = (storeLen >>> 8) & 0xff;
      chunks.push(Uint8Array.from([ESC, 0x61, 0x01]));
      // Model 2, module size 5, EC level M
      chunks.push(Uint8Array.from([GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]));
      chunks.push(Uint8Array.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x05]));
      chunks.push(Uint8Array.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]));
      chunks.push(Uint8Array.from([GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]));
      chunks.push(qrBytes);
      chunks.push(Uint8Array.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]));
      chunks.push(Uint8Array.from([LF]));
    }

    if (options.barcodeCode128) {
      const code = options.barcodeCode128.replace(/[^\x20-\x7e]/g, "");
      if (code.length > 0) {
        const data = Buffer.from(`{B${code}`, "ascii");
        chunks.push(Uint8Array.from([ESC, 0x61, 0x01]));
        chunks.push(Uint8Array.from([GS, 0x68, 56])); // height 56 dots
        chunks.push(Uint8Array.from([GS, 0x77, 2])); // width 2
        chunks.push(Uint8Array.from([GS, 0x48, 2])); // HRI below
        chunks.push(Uint8Array.from([GS, 0x6b, 73, data.length & 0xff]));
        chunks.push(data);
        chunks.push(Uint8Array.from([LF]));
      }
    }

    chunks.push(Uint8Array.from([LF, LF, LF]));
    if (options.cut !== false) {
      chunks.push(buildCutCommand(profile));
    }
    if (options.openDrawer && copy === 0) {
      chunks.push(buildDrawerKickCommand(profile));
    }
  }

  return concatBytes(chunks);
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Inspects an ESC/POS byte buffer to confirm structural commands (used in tests & diagnostics).
 */
export function inspectEscPosBuffer(bytes: Uint8Array): {
  readonly hasInit: boolean;
  readonly rasterBands: number;
  readonly hasCut: boolean;
  readonly hasDrawerKick: boolean;
  readonly byteLength: number;
} {
  let hasInit = false;
  let rasterBands = 0;
  let hasCut = false;
  let hasDrawerKick = false;

  for (let i = 0; i < bytes.length - 1; i += 1) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    if (b0 === ESC && b1 === 0x40) hasInit = true;
    if (b0 === ESC && b1 === 0x70 && i + 4 < bytes.length) hasDrawerKick = true;
    if (b0 === GS && b1 === 0x56 && i + 2 < bytes.length) hasCut = true;
    if (b0 === GS && b1 === 0x76 && bytes[i + 2] === 0x30 && i + 7 < bytes.length) {
      rasterBands += 1;
      const xL = bytes[i + 4] ?? 0;
      const xH = bytes[i + 5] ?? 0;
      const yL = bytes[i + 6] ?? 0;
      const yH = bytes[i + 7] ?? 0;
      const bandBytes = (xL + (xH << 8)) * (yL + (yH << 8));
      i += 7 + bandBytes;
    }
  }

  return {
    hasInit,
    rasterBands,
    hasCut,
    hasDrawerKick,
    byteLength: bytes.length,
  };
}
