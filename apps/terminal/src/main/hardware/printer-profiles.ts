/**
 * Configurable thermal printer model profiles and hardware settings (Blueprint M13 & Owner Phase 1C Profile).
 *
 * Supported profiles:
 * - Generic 80 mm ESC/POS (default, 576 dots / 48 columns @ 203 DPI)
 * - Generic 58 mm ESC/POS (384 dots / 32 columns @ 203 DPI)
 * - Epson TM-T82 / TM-T88
 * - Xprinter XP-80T / XP-Q200
 * - Black Copper BC-85AC
 */

export type PrinterProfileId =
  "generic_80mm" | "generic_58mm" | "epson_tm_t82" | "xprinter_xp_80t" | "black_copper_bc85ac";

export type PrinterTransportKind = "fake" | "usb" | "serial" | "lan";
export type PaperWidthMm = 58 | 80;
export type ReceiptRenderMode = "raster" | "text";
export type ReceiptLanguage = "en" | "ur" | "bilingual";

export interface PrinterProfileSpec {
  readonly id: PrinterProfileId;
  readonly displayName: string;
  readonly paperWidthMm: PaperWidthMm;
  readonly widthDots: number;
  readonly textColumns: number;
  readonly dpi: number;
  readonly cutMode: "partial" | "full";
  readonly feedLinesBeforeCut: number;
  readonly drawerPin: 0 | 1;
  readonly drawerPulseOnUnits: number;
  readonly drawerPulseOffUnits: number;
  readonly rasterChunkMaxHeight: number;
}

export const PRINTER_PROFILES: Readonly<Record<PrinterProfileId, PrinterProfileSpec>> = {
  generic_80mm: {
    id: "generic_80mm",
    displayName: "Generic 80 mm ESC/POS",
    paperWidthMm: 80,
    widthDots: 576,
    textColumns: 48,
    dpi: 203,
    cutMode: "partial",
    feedLinesBeforeCut: 4,
    drawerPin: 0,
    drawerPulseOnUnits: 25,
    drawerPulseOffUnits: 120,
    rasterChunkMaxHeight: 256,
  },
  generic_58mm: {
    id: "generic_58mm",
    displayName: "Generic 58 mm ESC/POS",
    paperWidthMm: 58,
    widthDots: 384,
    textColumns: 32,
    dpi: 203,
    cutMode: "partial",
    feedLinesBeforeCut: 4,
    drawerPin: 0,
    drawerPulseOnUnits: 25,
    drawerPulseOffUnits: 120,
    rasterChunkMaxHeight: 256,
  },
  epson_tm_t82: {
    id: "epson_tm_t82",
    displayName: "Epson TM-T82 / TM-T88 (80 mm)",
    paperWidthMm: 80,
    widthDots: 576,
    textColumns: 48,
    dpi: 203,
    cutMode: "partial",
    feedLinesBeforeCut: 3,
    drawerPin: 0,
    drawerPulseOnUnits: 25,
    drawerPulseOffUnits: 250,
    rasterChunkMaxHeight: 256,
  },
  xprinter_xp_80t: {
    id: "xprinter_xp_80t",
    displayName: "Xprinter XP-80T / XP-Q200 (80 mm)",
    paperWidthMm: 80,
    widthDots: 576,
    textColumns: 48,
    dpi: 203,
    cutMode: "partial",
    feedLinesBeforeCut: 4,
    drawerPin: 0,
    drawerPulseOnUnits: 50,
    drawerPulseOffUnits: 200,
    rasterChunkMaxHeight: 192,
  },
  black_copper_bc85ac: {
    id: "black_copper_bc85ac",
    displayName: "Black Copper BC-85AC (80 mm)",
    paperWidthMm: 80,
    widthDots: 576,
    textColumns: 48,
    dpi: 203,
    cutMode: "partial",
    feedLinesBeforeCut: 4,
    drawerPin: 0,
    drawerPulseOnUnits: 50,
    drawerPulseOffUnits: 250,
    rasterChunkMaxHeight: 192,
  },
};

export interface PrinterConfig {
  readonly profileId: PrinterProfileId;
  readonly transport: PrinterTransportKind;
  readonly paperWidthMm: PaperWidthMm;
  readonly renderMode: ReceiptRenderMode;
  readonly language: ReceiptLanguage;
  readonly copies: number;
  readonly autoPrintOnFinalize: boolean;
  readonly openDrawerOnCashSale: boolean;
  readonly usbDevicePath: string;
  readonly serialPortPath: string;
  readonly serialBaudRate: number;
  readonly lanHost: string;
  readonly lanPort: number;
  readonly lanTimeoutMs: number;
  readonly shopNameEn: string;
  readonly shopNameUr: string;
  readonly addressLine: string;
  readonly phone: string;
  readonly ntn: string;
  readonly strn: string;
  readonly footerEn: string;
  readonly footerUr: string;
  readonly fbrRequired: boolean;
  readonly fbrSandboxTest: boolean;
  readonly scannerMaxInterKeyMs: number;
  readonly scannerPrefix: string;
  readonly scannerSuffix: string;
}

export const DEFAULT_PRINTER_CONFIG: PrinterConfig = {
  profileId: "generic_80mm",
  transport: "fake",
  paperWidthMm: 80,
  renderMode: "raster",
  language: "en",
  copies: 1,
  autoPrintOnFinalize: true,
  openDrawerOnCashSale: true,
  usbDevicePath: "\\\\localhost\\POS-80",
  serialPortPath: "\\\\.\\COM3",
  serialBaudRate: 9600,
  lanHost: "192.168.1.200",
  lanPort: 9100,
  lanTimeoutMs: 3000,
  shopNameEn: "Al-Madina Super Mart",
  shopNameUr: "المدینہ سپر مارٹ",
  addressLine: "Main Boulevard, Block H, Gulberg, Lahore",
  phone: "042-35761234",
  ntn: "1234567-8",
  strn: "3277876123456",
  footerEn: "Thank you for shopping. Exchange within 7 days with original receipt.",
  footerUr: "خریداری کا شکریہ۔ اصل رسید کے ساتھ 7 دن میں تبدیلی ممکن ہے۔",
  fbrRequired: false,
  fbrSandboxTest: false,
  scannerMaxInterKeyMs: 35,
  scannerPrefix: "",
  scannerSuffix: "Enter",
};

export function resolveEffectiveProfile(config: PrinterConfig): PrinterProfileSpec {
  const base = PRINTER_PROFILES[config.profileId] ?? PRINTER_PROFILES.generic_80mm;
  const widthDots = config.paperWidthMm === 58 ? 384 : 576;
  const textColumns = config.paperWidthMm === 58 ? 32 : 48;
  return {
    ...base,
    paperWidthMm: config.paperWidthMm,
    widthDots,
    textColumns,
  };
}
