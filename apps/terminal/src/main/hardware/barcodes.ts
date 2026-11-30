/**
 * Pure TypeScript, zero-dependency barcode encoders for Mart POS receipts (Blueprint M13 & 7.10):
 * - Code 128B (ISO/IEC 15417) for bill number scanning on receipts and returns.
 * - QR Code (ISO/IEC 18004, Byte mode, Versions 1-8, Error Correction Level M) for FBR verification.
 */

// ============================================================================
// ISO/IEC 15417 Code 128B Encoder
// ============================================================================

const CODE128_PATTERNS: readonly string[] = [
  "212222",
  "222122",
  "222221",
  "121223",
  "121322",
  "131222",
  "122213",
  "122312",
  "132212",
  "221213",
  "221312",
  "231212",
  "112232",
  "122132",
  "122231",
  "113222",
  "123122",
  "123221",
  "223211",
  "221132",
  "221231",
  "213212",
  "223112",
  "312131",
  "311222",
  "321122",
  "321221",
  "312212",
  "322112",
  "322211",
  "212123",
  "212321",
  "232121",
  "111323",
  "131123",
  "131321",
  "112313",
  "132113",
  "132311",
  "211313",
  "231113",
  "231311",
  "112133",
  "112331",
  "132131",
  "113123",
  "113321",
  "133121",
  "313121",
  "211331",
  "231131",
  "213113",
  "213311",
  "213131",
  "311123",
  "311321",
  "331121",
  "312113",
  "312311",
  "332111",
  "314111",
  "221411",
  "431111",
  "111224",
  "111422",
  "121124",
  "121421",
  "141122",
  "141221",
  "112214",
  "112412",
  "122114",
  "122411",
  "142112",
  "142211",
  "241211",
  "221114",
  "413111",
  "241112",
  "134111",
  "111242",
  "121142",
  "121241",
  "114212",
  "124112",
  "124211",
  "411212",
  "421112",
  "421211",
  "212141",
  "214121",
  "412121",
  "111143",
  "111341",
  "131141",
  "114113",
  "114311",
  "411113",
  "411311",
  "113141",
  "114131",
  "311141",
  "411131",
  "211412",
  "211214",
  "211232",
  "2331112",
];

const CODE128_START_B = 104;
const CODE128_STOP = 106;

export interface Code128Encoded {
  readonly text: string;
  readonly modules: Uint8Array;
  readonly quietZoneModules: number;
}

export function encodeCode128B(rawText: string): Code128Encoded {
  const sanitized = rawText.replace(/[^\x20-\x7e]/g, "");
  const text = sanitized.length > 0 ? sanitized : "000000";
  const codes: number[] = [CODE128_START_B];
  let checksum = CODE128_START_B;

  for (let i = 0; i < text.length; i += 1) {
    const val = text.charCodeAt(i) - 32;
    codes.push(val);
    checksum = (checksum + val * (i + 1)) % 103;
  }
  codes.push(checksum);
  codes.push(CODE128_STOP);

  const quietZoneModules = 10;
  const bits: number[] = [];
  for (let q = 0; q < quietZoneModules; q += 1) bits.push(0);

  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    if (!pattern) continue;
    for (let i = 0; i < pattern.length; i += 1) {
      const width = Number(pattern[i]);
      const isBar = i % 2 === 0 ? 1 : 0;
      for (let w = 0; w < width; w += 1) {
        bits.push(isBar);
      }
    }
  }

  for (let q = 0; q < quietZoneModules; q += 1) bits.push(0);
  return {
    text,
    modules: Uint8Array.from(bits),
    quietZoneModules,
  };
}

// ============================================================================
// ISO/IEC 18004 QR Code Encoder (Byte Mode, EC Level M, Versions 1..8)
// ============================================================================

interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly dataCodewords: number;
  readonly ecPerBlock: number;
  readonly numBlocks: number;
  readonly alignmentCenters: readonly number[];
}

// Error correction level M parameters from ISO/IEC 18004 Table 9
const QR_VERSIONS_M: readonly QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 16, ecPerBlock: 10, numBlocks: 1, alignmentCenters: [] },
  {
    version: 2,
    size: 25,
    dataCodewords: 28,
    ecPerBlock: 16,
    numBlocks: 1,
    alignmentCenters: [6, 18],
  },
  {
    version: 3,
    size: 29,
    dataCodewords: 44,
    ecPerBlock: 26,
    numBlocks: 1,
    alignmentCenters: [6, 22],
  },
  {
    version: 4,
    size: 33,
    dataCodewords: 64,
    ecPerBlock: 18,
    numBlocks: 2,
    alignmentCenters: [6, 26],
  },
  {
    version: 5,
    size: 37,
    dataCodewords: 86,
    ecPerBlock: 24,
    numBlocks: 2,
    alignmentCenters: [6, 30],
  },
  {
    version: 6,
    size: 41,
    dataCodewords: 108,
    ecPerBlock: 16,
    numBlocks: 4,
    alignmentCenters: [6, 34],
  },
  {
    version: 7,
    size: 45,
    dataCodewords: 124,
    ecPerBlock: 18,
    numBlocks: 4,
    alignmentCenters: [6, 22, 38],
  },
  {
    version: 8,
    size: 49,
    dataCodewords: 154,
    ecPerBlock: 22,
    numBlocks: 4,
    alignmentCenters: [6, 24, 42],
  },
];

// GF(256) tables with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255] ?? 0;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a] ?? 0) + (GF_LOG[b] ?? 0)] ?? 0;
}

function reedSolomonGenerator(degree: number): Uint8Array {
  let poly = Uint8Array.from([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i] ?? 1;
    for (let j = 0; j < poly.length; j += 1) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, factor);
    }
    poly = next;
  }
  return poly;
}

function reedSolomonCompute(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = reedSolomonGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ (rem[0] ?? 0);
    for (let i = 0; i < ecCount - 1; i += 1) {
      rem[i] = (rem[i + 1] ?? 0) ^ gfMul(gen[i + 1] ?? 0, factor);
    }
    rem[ecCount - 1] = gfMul(gen[ecCount] ?? 0, factor);
  }
  return rem;
}

// Precomputed BCH(15,5) format strings for EC Level M (indicator 00) and masks 0..7, XORed with 0x5412
const FORMAT_BITS_M: readonly number[] = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

// Version information (18-bit BCH) for versions 7 and 8
const VERSION_INFO_BITS: Readonly<Record<number, number>> = {
  7: 0x07c94,
  8: 0x085bc,
};

export interface QrMatrix {
  readonly version: number;
  readonly size: number;
  /** Row-major 0 (light) or 1 (dark), length = size * size */
  readonly modules: Uint8Array;
}

function evaluateMaskPenalty(modules: Uint8Array, size: number): number {
  let penalty = 0;
  // Rule 1: adjacent runs >= 5
  for (let y = 0; y < size; y += 1) {
    let runColor = modules[y * size] ?? 0;
    let runLen = 1;
    for (let x = 1; x < size; x += 1) {
      const c = modules[y * size + x] ?? 0;
      if (c === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  }
  for (let x = 0; x < size; x += 1) {
    let runColor = modules[x] ?? 0;
    let runLen = 1;
    for (let y = 1; y < size; y += 1) {
      const c = modules[y * size + x] ?? 0;
      if (c === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks of same color
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y * size + x] ?? 0;
      if (
        c === (modules[y * size + x + 1] ?? 0) &&
        c === (modules[(y + 1) * size + x] ?? 0) &&
        c === (modules[(y + 1) * size + x + 1] ?? 0)
      ) {
        penalty += 3;
      }
    }
  }
  return penalty;
}

function maskCondition(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

export function encodeQrMatrix(rawText: string): QrMatrix {
  const bytes = Buffer.from(rawText, "utf8");
  // Byte mode needs 4 mode bits + 8 length bits + 8 * len bits + up to 4 terminator bits
  const requiredCodewords = Math.ceil((12 + bytes.length * 8) / 8);
  const fallbackSpec = QR_VERSIONS_M[QR_VERSIONS_M.length - 1];
  const spec = QR_VERSIONS_M.find((v) => v.dataCodewords >= requiredCodewords) ?? fallbackSpec;
  if (!spec) {
    throw new Error("QR version table is empty.");
  }
  const maxPayload = Math.max(0, spec.dataCodewords - 2);
  const payload = bytes.length > maxPayload ? bytes.subarray(0, maxPayload) : bytes;

  // Build bit buffer
  const bitBuf: number[] = [];
  const pushBits = (val: number, count: number): void => {
    for (let i = count - 1; i >= 0; i -= 1) {
      bitBuf.push((val >>> i) & 1);
    }
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);

  const totalDataBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, totalDataBits - bitBuf.length);
  pushBits(0, termLen);
  while (bitBuf.length % 8 !== 0) bitBuf.push(0);

  const dataCodewords = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bitBuf.length / 8; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | (bitBuf[i * 8 + b] ?? 0);
    }
    dataCodewords[i] = byte;
  }
  let padIdx = 0;
  const padBytes = [0xec, 0x11];
  for (let i = bitBuf.length / 8; i < spec.dataCodewords; i += 1) {
    dataCodewords[i] = padBytes[padIdx % 2] ?? 0xec;
    padIdx += 1;
  }

  // Split into RS blocks & interleave
  const shortBlockLen = Math.floor(spec.dataCodewords / spec.numBlocks);
  const numLongBlocks = spec.dataCodewords % spec.numBlocks;
  const numShortBlocks = spec.numBlocks - numLongBlocks;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let b = 0; b < spec.numBlocks; b += 1) {
    const len = shortBlockLen + (b >= numShortBlocks ? 1 : 0);
    const block = dataCodewords.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(block);
    ecBlocks.push(reedSolomonCompute(block, spec.ecPerBlock));
  }

  const finalCodewords: number[] = [];
  const maxDataLen = shortBlockLen + (numLongBlocks > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i] ?? 0);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const blk of ecBlocks) {
      finalCodewords.push(blk[i] ?? 0);
    }
  }

  const size = spec.size;
  const baseModules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFn = (row: number, col: number, dark: boolean): void => {
    if (row < 0 || row >= size || col < 0 || col >= size) return;
    baseModules[row * size + col] = dark ? 1 : 0;
    isFunction[row * size + col] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (top: number, left: number): void => {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const r = top + dy;
        const c = left + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const dark =
          inOuter &&
          (dy === 0 ||
            dy === 6 ||
            dx === 0 ||
            dx === 6 ||
            (dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4));
        setFn(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  for (const cy of spec.alignmentCenters) {
    for (const cx of spec.alignmentCenters) {
      if (isFunction[cy * size + cx] === 1) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dist = Math.max(Math.abs(dy), Math.abs(dx));
          setFn(cy + dy, cx + dx, dist !== 1);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    if (isFunction[6 * size + i] === 0) setFn(6, i, i % 2 === 0);
    if (isFunction[i * size + 6] === 0) setFn(i, 6, i % 2 === 0);
  }

  // Dark module & reserve format info areas
  setFn(size - 8, 8, true);
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      isFunction[8 * size + i] = 1;
      isFunction[i * size + 8] = 1;
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    isFunction[8 * size + i] = 1;
    isFunction[i * size + 8] = 1;
  }

  // Reserve and draw version info for versions >= 7
  const verBits = VERSION_INFO_BITS[spec.version];
  if (verBits !== undefined) {
    for (let i = 0; i < 18; i += 1) {
      const bit = ((verBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  // Place data bits in zig-zag order
  const dataBits: number[] = [];
  for (const cw of finalCodewords) {
    for (let b = 7; b >= 0; b -= 1) dataBits.push((cw >>> b) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const col = right - dx;
        if (isFunction[row * size + col] === 0) {
          baseModules[row * size + col] = bitIdx < dataBits.length ? (dataBits[bitIdx] ?? 0) : 0;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  // Pick best mask
  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestModules = new Uint8Array(size * size);

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = new Uint8Array(baseModules);
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (isFunction[r * size + c] === 0 && maskCondition(mask, r, c)) {
          candidate[r * size + c] = (candidate[r * size + c] ?? 0) ^ 1;
        }
      }
    }
    // Apply format bits
    const fmt = FORMAT_BITS_M[mask] ?? 0;
    for (let i = 0; i <= 5; i += 1) candidate[8 * size + i] = (fmt >>> (14 - i)) & 1;
    candidate[8 * size + 7] = (fmt >>> 8) & 1;
    candidate[8 * size + 8] = (fmt >>> 7) & 1;
    candidate[7 * size + 8] = (fmt >>> 6) & 1;
    for (let i = 9; i < 15; i += 1) candidate[(14 - i) * size + 8] = (fmt >>> (14 - i)) & 1;

    for (let i = 0; i < 8; i += 1) candidate[8 * size + (size - 1 - i)] = (fmt >>> i) & 1;
    for (let i = 8; i < 15; i += 1) candidate[(size - 15 + i) * size + 8] = (fmt >>> i) & 1;

    const pen = evaluateMaskPenalty(candidate, size);
    if (pen < bestPenalty) {
      bestPenalty = pen;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  void bestMask;

  return { version: spec.version, size, modules: bestModules };
}

/**
 * Generates an inline SVG string for a QR matrix (zero external deps, crisp at any DPI).
 */
export function qrMatrixToSvg(qr: QrMatrix, pixelSize = 132): string {
  const quiet = 2;
  const total = qr.size + quiet * 2;
  const rects: string[] = [];
  for (let y = 0; y < qr.size; y += 1) {
    for (let x = 0; x < qr.size; x += 1) {
      if (qr.modules[y * qr.size + x] === 1) {
        rects.push(`<rect x="${x + quiet}" y="${y + quiet}" width="1" height="1"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><g fill="#000000">${rects.join("")}</g></svg>`;
}

/**
 * Generates an inline SVG string for a Code 128B barcode.
 */
export function code128ToSvg(encoded: Code128Encoded, heightPx = 44): string {
  const w = encoded.modules.length;
  const rects: string[] = [];
  let x = 0;
  while (x < w) {
    if (encoded.modules[x] === 1) {
      let run = 1;
      while (x + run < w && encoded.modules[x + run] === 1) run += 1;
      rects.push(`<rect x="${x}" y="0" width="${run}" height="${heightPx}"/>`);
      x += run;
    } else {
      x += 1;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${heightPx}" viewBox="0 0 ${w} ${heightPx}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="${w}" height="${heightPx}" fill="#ffffff"/><g fill="#000000">${rects.join("")}</g></svg>`;
}
