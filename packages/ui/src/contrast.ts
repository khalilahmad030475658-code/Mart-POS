/**
 * Module invariants:
 * - Implements WCAG 2.1 relative luminance and contrast ratio on 6-digit hex colors.
 * - Used by automated contrast tests in Vitest and CI (Blueprint 7.3 & 7.9).
 */
const HEX_REGEX = /^#([0-9a-fA-F]{6})$/;

function parseHexChannel(hexPair: string): number {
  const srgb = parseInt(hexPair, 16) / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const match = HEX_REGEX.exec(hex.trim());
  if (!match || !match[1]) {
    throw new Error(`Invalid 6-digit hex color: ${hex}`);
  }
  const body = match[1];
  const r = parseHexChannel(body.slice(0, 2));
  const g = parseHexChannel(body.slice(2, 4));
  const b = parseHexChannel(body.slice(4, 6));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
