/**
 * Receipt document loader & multi-mode renderer (Blueprint M13, 7.10, 2.2 C2/C3).
 *
 * Invariants:
 * - Sale receipts ALWAYS load totals, lines, taxes, and payments strictly from stored
 *   finalized SQLite rows so printed totals match screen and database totals to the exact paisa.
 * - Mandatory FBR compliance guard (C2/C3): when fbrRequired=true, refuses to render a normal
 *   receipt unless either FBR_CONFIRMED with a fiscal number OR explicit OFFLINE_PENDING/FBR_RETRY
 *   offline marker is set.
 * - Renders to:
 *   1) Deterministic 1-bit MonochromeBitmap (384 dots @ 58mm, 576 dots @ 80mm) -> ESC/POS GS v 0
 *   2) Fast English ESC/POS text lines (32 cols @ 58mm, 48 cols @ 80mm)
 *   3) Exact-width HTML preview with locally bundled Noto Naskh Arabic / IBM Plex fonts for
 *      genuine shaped Urdu RTL rasterization in Electron/Chromium & Playwright golden-image tests.
 */
import { toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, formatPkr, formatQuantity, Money, Quantity } from "@mart-pos/domain";
import { formatBusinessDate, formatShiftTime } from "@mart-pos/i18n";
import { code128ToSvg, encodeCode128B, encodeQrMatrix, qrMatrixToSvg } from "./barcodes.js";
import { MonochromeBitmap } from "./bitmap.js";
import type { EscPosTextLine } from "./escpos.js";
import type { PrinterConfig, PrinterProfileSpec, ReceiptLanguage } from "./printer-profiles.js";

export type FiscalReceiptBlock =
  | { readonly kind: "none" }
  | {
      readonly kind: "confirmed";
      readonly fiscalNumber: string;
      readonly qrData: string;
      readonly isSandboxTest: boolean;
    }
  | {
      readonly kind: "offline_pending";
      readonly noteEn: string;
      readonly noteUr: string;
      readonly isSandboxTest: boolean;
    };

export interface ReceiptLineItem {
  readonly lineNo: number;
  readonly nameEn: string;
  readonly nameUr: string;
  readonly receiptName: string;
  readonly unitName: string;
  readonly qtyMilli: bigint;
  readonly unitPricePaisa: bigint;
  readonly discountPaisa: bigint;
  readonly taxCode: string;
  readonly taxPaisa: bigint;
  readonly lineTotalPaisa: bigint;
}

export interface ReceiptPaymentItem {
  readonly method: string;
  readonly amountPaisa: bigint;
  readonly tenderedPaisa: bigint;
  readonly changePaisa: bigint;
  readonly reference: string | null;
}

export interface ReceiptDocument {
  readonly docType: "sale" | "z_report" | "x_report" | "test" | "label" | "customer_payment";
  readonly docId: string;
  readonly docNumber: string;
  readonly language: ReceiptLanguage;
  readonly isReprint: boolean;
  readonly shopNameEn: string;
  readonly shopNameUr: string;
  readonly addressLine: string;
  readonly phone: string;
  readonly ntn: string;
  readonly strn: string;
  readonly terminalCode: string;
  readonly businessDate: string;
  readonly timestampIso: string;
  readonly cashierName: string;
  readonly customerName: string | null;
  readonly lines: readonly ReceiptLineItem[];
  readonly subtotalPaisa: bigint;
  readonly discountPaisa: bigint;
  readonly taxPaisa: bigint;
  readonly roundingPaisa: bigint;
  readonly totalPaisa: bigint;
  readonly payments: readonly ReceiptPaymentItem[];
  readonly totalTenderedPaisa: bigint;
  readonly totalChangePaisa: bigint;
  readonly fbr: FiscalReceiptBlock;
  readonly footerEn: string;
  readonly footerUr: string;
  readonly barcodeValue: string;
  readonly customSections?: readonly {
    readonly heading: string;
    readonly rows: readonly { readonly label: string; readonly value: string }[];
  }[];
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function padColumns(left: string, right: string, width: number): string {
  const cleanLeft = left.replace(/[^\x20-\x7e]/g, " ");
  const cleanRight = right.replace(/[^\x20-\x7e]/g, " ");
  const maxLeft = Math.max(4, width - cleanRight.length - 1);
  const trimmedLeft =
    cleanLeft.length > maxLeft ? cleanLeft.slice(0, Math.max(1, maxLeft - 1)) + "." : cleanLeft;
  const gap = Math.max(1, width - trimmedLeft.length - cleanRight.length);
  return `${trimmedLeft}${" ".repeat(gap)}${cleanRight}`;
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    if (!line) {
      line = w.slice(0, maxChars);
    } else if (line.length + 1 + w.length <= maxChars) {
      line = `${line} ${w}`;
    } else {
      out.push(line);
      line = w.slice(0, maxChars);
    }
  }
  if (line) out.push(line);
  return out;
}

function formatMoneyPlain(paisa: bigint): string {
  return formatPkr(Money.fromPaisa(paisa), { grouping: "international", digits: "latin" });
}

/**
 * Loads a finalized sale strictly from SQLite and applies mandatory FBR C2/C3 compliance checks.
 */
export function buildSaleReceiptDocument(
  conn: LocalDatabaseConnection,
  tenantId: string,
  saleId: string,
  config: PrinterConfig,
  options: { readonly language?: ReceiptLanguage; readonly isReprint?: boolean } = {},
): ReceiptDocument {
  const sale = conn.raw
    .prepare(
      `SELECT s.id, s.number, s.terminal_code, s.business_date, s.device_time,
              s.subtotal_paisa, s.discount_paisa, s.tax_paisa, s.rounding_paisa, s.total_paisa,
              s.status, s.fiscal_state, s.fiscal_number,
              u.name AS cashier_name,
              c.name AS customer_name
       FROM sales s
       JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
       LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
       WHERE s.tenant_id = ? AND s.id = ?`,
    )
    .get(tenantId, saleId) as
    | {
        id: string;
        number: string | null;
        terminal_code: string;
        business_date: string;
        device_time: string;
        subtotal_paisa: number | bigint;
        discount_paisa: number | bigint;
        tax_paisa: number | bigint;
        rounding_paisa: number | bigint;
        total_paisa: number | bigint;
        status: string;
        fiscal_state: string;
        fiscal_number: string | null;
        cashier_name: string;
        customer_name: string | null;
      }
    | undefined;

  if (!sale || sale.status !== "FINALIZED" || !sale.number) {
    throw new DomainError("SALE_NOT_FOUND", "Finalized bill was not found for receipt printing.");
  }

  // Blueprint 2.2 (C2 & C3): Never print a normal-looking final receipt for an FBR-required shop
  // unless it carries a verified FBR number + QR OR an explicit offline marker.
  let fbr: FiscalReceiptBlock = { kind: "none" };
  if (config.fbrRequired) {
    if (sale.fiscal_state === "FBR_CONFIRMED" && sale.fiscal_number?.trim()) {
      fbr = {
        kind: "confirmed",
        fiscalNumber: sale.fiscal_number.trim(),
        qrData: `FBR:${sale.fiscal_number.trim()}|INV:${sale.number}|TOT:${toBigIntValue(sale.total_paisa).toString(10)}`,
        isSandboxTest: config.fbrSandboxTest,
      };
    } else if (sale.fiscal_state === "OFFLINE_PENDING" || sale.fiscal_state === "FBR_RETRY") {
      fbr = {
        kind: "offline_pending",
        noteEn: "OFFLINE RECEIPT - FBR REPORTING PENDING",
        noteUr: "آف لائن رسید - ایف بی آر رپورٹنگ زیر التواء ہے",
        isSandboxTest: config.fbrSandboxTest,
      };
    } else {
      throw new DomainError(
        "FBR_RECEIPT_BLOCKED",
        "FBR fiscal number or explicit offline status is required before printing this receipt.",
      );
    }
  } else if (sale.fiscal_state === "FBR_CONFIRMED" && sale.fiscal_number?.trim()) {
    fbr = {
      kind: "confirmed",
      fiscalNumber: sale.fiscal_number.trim(),
      qrData: `FBR:${sale.fiscal_number.trim()}|INV:${sale.number}|TOT:${toBigIntValue(sale.total_paisa).toString(10)}`,
      isSandboxTest: config.fbrSandboxTest,
    };
  }

  const lineRows = conn.raw
    .prepare(
      `SELECT sl.line_no, sl.qty_milli, sl.unit_price_paisa, sl.discount_paisa,
              sl.tax_code, sl.tax_paisa, sl.line_total_paisa,
              i.name_en, i.name_ur, i.receipt_name,
              iu.unit_name
       FROM sale_lines sl
       JOIN items i ON i.tenant_id = sl.tenant_id AND i.id = sl.item_id
       JOIN item_units iu ON iu.tenant_id = sl.tenant_id AND iu.id = sl.unit_id
       WHERE sl.tenant_id = ? AND sl.sale_id = ?
       ORDER BY sl.line_no ASC`,
    )
    .all(tenantId, saleId) as {
    line_no: number;
    qty_milli: number | bigint;
    unit_price_paisa: number | bigint;
    discount_paisa: number | bigint;
    tax_code: string;
    tax_paisa: number | bigint;
    line_total_paisa: number | bigint;
    name_en: string;
    name_ur: string;
    receipt_name: string;
    unit_name: string;
  }[];

  const payRows = conn.raw
    .prepare(
      `SELECT method, amount_paisa, tendered_paisa, change_paisa, reference
       FROM sale_payments
       WHERE tenant_id = ? AND sale_id = ?
       ORDER BY rowid ASC`,
    )
    .all(tenantId, saleId) as {
    method: string;
    amount_paisa: number | bigint;
    tendered_paisa: number | bigint;
    change_paisa: number | bigint;
    reference: string | null;
  }[];

  const payments: ReceiptPaymentItem[] = payRows.map((p) => ({
    method: p.method,
    amountPaisa: toBigIntValue(p.amount_paisa),
    tenderedPaisa: toBigIntValue(p.tendered_paisa),
    changePaisa: toBigIntValue(p.change_paisa),
    reference: p.reference,
  }));

  let totalTenderedPaisa = 0n;
  let totalChangePaisa = 0n;
  for (const p of payments) {
    totalTenderedPaisa += p.tenderedPaisa;
    totalChangePaisa += p.changePaisa;
  }

  return {
    docType: "sale",
    docId: sale.id,
    docNumber: sale.number,
    language: options.language ?? config.language,
    isReprint: options.isReprint ?? false,
    shopNameEn: config.shopNameEn,
    shopNameUr: config.shopNameUr,
    addressLine: config.addressLine,
    phone: config.phone,
    ntn: config.ntn,
    strn: config.strn,
    terminalCode: sale.terminal_code,
    businessDate: sale.business_date,
    timestampIso: sale.device_time,
    cashierName: sale.cashier_name,
    customerName: sale.customer_name,
    lines: lineRows.map((l) => ({
      lineNo: l.line_no,
      nameEn: l.name_en,
      nameUr: l.name_ur,
      receiptName: l.receipt_name,
      unitName: l.unit_name,
      qtyMilli: toBigIntValue(l.qty_milli),
      unitPricePaisa: toBigIntValue(l.unit_price_paisa),
      discountPaisa: toBigIntValue(l.discount_paisa),
      taxCode: l.tax_code,
      taxPaisa: toBigIntValue(l.tax_paisa),
      lineTotalPaisa: toBigIntValue(l.line_total_paisa),
    })),
    subtotalPaisa: toBigIntValue(sale.subtotal_paisa),
    discountPaisa: toBigIntValue(sale.discount_paisa),
    taxPaisa: toBigIntValue(sale.tax_paisa),
    roundingPaisa: toBigIntValue(sale.rounding_paisa),
    totalPaisa: toBigIntValue(sale.total_paisa),
    payments,
    totalTenderedPaisa,
    totalChangePaisa,
    fbr,
    footerEn: config.footerEn,
    footerUr: config.footerUr,
    barcodeValue: sale.number,
  };
}

export function buildDiagnosticTestReceipt(
  config: PrinterConfig,
  terminalCode: string,
  businessDate: string,
  timestampIso: string,
  language?: ReceiptLanguage,
): ReceiptDocument {
  return {
    docType: "test",
    docId: `diag-${timestampIso}`,
    docNumber: `TEST-${terminalCode}-000001`,
    language: language ?? config.language,
    isReprint: false,
    shopNameEn: config.shopNameEn,
    shopNameUr: config.shopNameUr,
    addressLine: config.addressLine,
    phone: config.phone,
    ntn: config.ntn,
    strn: config.strn,
    terminalCode,
    businessDate,
    timestampIso,
    cashierName: "Hardware Diagnostics",
    customerName: null,
    lines: [
      {
        lineNo: 1,
        nameEn: "Guard Basmati Rice 1kg",
        nameUr: "گارڈ باسمتی چاول 1 کلو",
        receiptName: "Guard Basmati Rice 1kg",
        unitName: "pkt",
        qtyMilli: 2_000n,
        unitPricePaisa: 34_000n,
        discountPaisa: 0n,
        taxCode: "EXEMPT",
        taxPaisa: 0n,
        lineTotalPaisa: 68_000n,
      },
      {
        lineNo: 2,
        nameEn: "Dalda Cooking Oil 1L",
        nameUr: "ڈالڈا کوکنگ آئل 1 لیٹر",
        receiptName: "Dalda Cooking Oil 1L",
        unitName: "pkt",
        qtyMilli: 1_000n,
        unitPricePaisa: 52_000n,
        discountPaisa: 2_000n,
        taxCode: "STD_18",
        taxPaisa: 7_627n,
        lineTotalPaisa: 50_000n,
      },
    ],
    subtotalPaisa: 120_000n,
    discountPaisa: 2_000n,
    taxPaisa: 7_627n,
    roundingPaisa: 0n,
    totalPaisa: 118_000n,
    payments: [
      {
        method: "cash",
        amountPaisa: 118_000n,
        tenderedPaisa: 150_000n,
        changePaisa: 32_000n,
        reference: null,
      },
    ],
    totalTenderedPaisa: 150_000n,
    totalChangePaisa: 32_000n,
    fbr: {
      kind: "confirmed",
      fiscalNumber: "TEST-FBR-2026-000123",
      qrData: "MART-POS-PRINTER-TEST-80MM",
      isSandboxTest: true,
    },
    footerEn: config.footerEn,
    footerUr: config.footerUr,
    barcodeValue: `TEST-${terminalCode}-000001`,
  };
}

/**
 * Serializes ReceiptDocument into JSON-safe wire object (bigints as decimal strings).
 */
export function serializeReceiptDocument(doc: ReceiptDocument): string {
  return JSON.stringify(doc, (_key, val: unknown) =>
    typeof val === "bigint" ? val.toString(10) : val,
  );
}

/**
 * Renders ReceiptDocument into fast English ESC/POS text lines (32 cols @ 58mm, 48 cols @ 80mm).
 */
export function renderReceiptToTextLines(
  doc: ReceiptDocument,
  profile: PrinterProfileSpec,
): {
  readonly lines: EscPosTextLine[];
  readonly qrData: string | null;
  readonly barcodeCode128: string;
} {
  const cols = profile.textColumns;
  const rule = "-".repeat(cols);
  const doubleRule = "=".repeat(cols);
  const out: EscPosTextLine[] = [];

  out.push({ text: doc.shopNameEn.toUpperCase(), align: "center", bold: true, doubleHeight: true });
  for (const addr of wrapText(doc.addressLine, cols)) {
    out.push({ text: addr, align: "center" });
  }
  if (doc.phone) out.push({ text: `Tel: ${doc.phone}`, align: "center" });
  if (doc.ntn || doc.strn) {
    out.push({ text: `NTN: ${doc.ntn}  STRN: ${doc.strn}`, align: "center" });
  }
  if (doc.isReprint) {
    out.push({ text: "*** REPRINT COPY ***", align: "center", bold: true });
  }
  if (doc.docType === "test") {
    out.push({ text: "*** PRINTER DIAGNOSTIC TEST ***", align: "center", bold: true });
  }
  out.push({ text: rule });

  const dateText = formatBusinessDate(doc.businessDate);
  const timeText = formatShiftTime(doc.timestampIso, "24h");
  out.push({ text: padColumns(`Bill: ${doc.docNumber}`, `Counter: ${doc.terminalCode}`, cols) });
  out.push({
    text: padColumns(`Date: ${dateText} ${timeText}`, `Cashier: ${doc.cashierName}`, cols),
  });
  if (doc.customerName) {
    out.push({ text: `Customer: ${doc.customerName}` });
  }
  out.push({ text: rule });

  if (doc.customSections && doc.customSections.length > 0) {
    for (const sec of doc.customSections) {
      out.push({ text: sec.heading.toUpperCase(), bold: true });
      for (const r of sec.rows) {
        out.push({ text: padColumns(r.label, r.value, cols) });
      }
      out.push({ text: rule });
    }
  } else {
    out.push({ text: padColumns("Item", "Qty x Rate    Amount", cols), bold: true });
    for (const l of doc.lines) {
      const qtyStr = formatQuantity(Quantity.fromMilli(l.qtyMilli));
      const rateStr = formatMoneyPlain(l.unitPricePaisa);
      const amtStr = formatMoneyPlain(l.lineTotalPaisa);
      out.push({ text: l.receiptName.slice(0, cols) });
      out.push({ text: padColumns(`  ${qtyStr} ${l.unitName} x ${rateStr}`, amtStr, cols) });
      if (l.discountPaisa > 0n) {
        out.push({
          text: padColumns("  Line discount", `-${formatMoneyPlain(l.discountPaisa)}`, cols),
        });
      }
    }
    out.push({ text: rule });
    out.push({ text: padColumns("Subtotal", formatMoneyPlain(doc.subtotalPaisa), cols) });
    if (doc.discountPaisa > 0n) {
      out.push({ text: padColumns("Discount", `-${formatMoneyPlain(doc.discountPaisa)}`, cols) });
    }
    out.push({ text: padColumns("Sales Tax", formatMoneyPlain(doc.taxPaisa), cols) });
    if (doc.roundingPaisa !== 0n) {
      out.push({ text: padColumns("Cash Rounding", formatMoneyPlain(doc.roundingPaisa), cols) });
    }
    out.push({ text: doubleRule });
    out.push({
      text: padColumns("TOTAL", formatMoneyPlain(doc.totalPaisa), cols),
      bold: true,
      doubleHeight: true,
    });
    out.push({ text: doubleRule });

    for (const p of doc.payments) {
      const label = p.reference
        ? `${p.method.toUpperCase()} (${p.reference})`
        : p.method.toUpperCase();
      out.push({ text: padColumns(label, formatMoneyPlain(p.tenderedPaisa), cols) });
    }
    if (doc.totalChangePaisa > 0n) {
      out.push({
        text: padColumns("CHANGE DUE", formatMoneyPlain(doc.totalChangePaisa), cols),
        bold: true,
      });
    }
  }

  let qrData: string | null = null;
  if (doc.fbr.kind === "confirmed") {
    out.push({ text: rule });
    if (doc.fbr.isSandboxTest) {
      out.push({ text: "[ TEST / SANDBOX FISCAL INVOICE ]", align: "center", bold: true });
    }
    out.push({ text: `FBR Invoice No: ${doc.fbr.fiscalNumber}`, align: "center", bold: true });
    qrData = doc.fbr.qrData;
  } else if (doc.fbr.kind === "offline_pending") {
    out.push({ text: rule });
    out.push({ text: doc.fbr.noteEn, align: "center", bold: true });
  }

  out.push({ text: rule });
  for (const fl of wrapText(doc.footerEn, cols)) {
    out.push({ text: fl, align: "center" });
  }

  return { lines: out, qrData, barcodeCode128: doc.barcodeValue };
}

/**
 * Renders ReceiptDocument into a deterministic 1-bit MonochromeBitmap at printer dot width
 * (384 dots @ 58mm, 576 dots @ 80mm), ready for ESC/POS GS v 0 raster printing & PNG golden checks.
 */
export function renderReceiptToBitmap(
  doc: ReceiptDocument,
  profile: PrinterProfileSpec,
): MonochromeBitmap {
  const width = profile.widthDots;
  const insetPx = 12;
  const scale = width <= 384 ? 1 : 2;
  const lineH = 7 * scale + 6;
  const titleScale = width <= 384 ? 2 : 3;
  const charsPerLine = Math.floor((width - insetPx * 2) / (6 * scale));

  // First pass: estimate generous height, then crop tightly at final cursorY
  const estimatedHeight = Math.max(
    600,
    380 + doc.lines.length * (lineH * 3) + (doc.customSections?.length ?? 0) * 260 + 320,
  );
  const canvas = new MonochromeBitmap(width, estimatedHeight);
  let y = 16;

  const drawCentered = (text: string, s: number, bold = false): void => {
    const clean = text.replace(/[^\x20-\x7e]/g, " ");
    const tw = canvas.measureTextWidth(clean, s);
    const x = Math.max(insetPx, Math.floor((width - tw) / 2));
    canvas.drawText(clean, x, y, { scale: s, bold });
    y += 7 * s + 6;
  };

  const drawPair = (left: string, right: string, bold = false, s = scale): void => {
    const cleanLeft = left.replace(/[^\x20-\x7e]/g, " ");
    const cleanRight = right.replace(/[^\x20-\x7e]/g, " ");
    const rw = canvas.measureTextWidth(cleanRight, s);
    const maxLeftPx = width - insetPx * 2 - rw - 8;
    const maxLeftChars = Math.max(4, Math.floor(maxLeftPx / (6 * s)));
    const trimmedLeft =
      cleanLeft.length > maxLeftChars
        ? cleanLeft.slice(0, Math.max(1, maxLeftChars - 1)) + "."
        : cleanLeft;
    canvas.drawText(trimmedLeft, insetPx, y, { scale: s, bold });
    canvas.drawText(cleanRight, Math.max(insetPx, width - insetPx - rw), y, { scale: s, bold });
    y += 7 * s + 6;
  };

  // Monochrome shop badge frame at top
  canvas.drawSolidRule(y, 3, insetPx);
  y += 10;
  drawCentered(doc.shopNameEn.toUpperCase(), titleScale, true);
  for (const addr of wrapText(doc.addressLine, charsPerLine)) {
    drawCentered(addr, scale);
  }
  if (doc.phone) drawCentered(`Tel: ${doc.phone}`, scale);
  if (doc.ntn || doc.strn) drawCentered(`NTN: ${doc.ntn}  STRN: ${doc.strn}`, scale);
  if (doc.isReprint) drawCentered("*** REPRINT COPY ***", scale, true);
  if (doc.docType === "test") drawCentered("*** PRINTER DIAGNOSTIC TEST ***", scale, true);
  if (doc.language === "ur" || doc.language === "bilingual") {
    drawCentered(`[URDU / RTL MODE: ${profile.paperWidthMm}mm]`, scale, true);
  }

  y += 4;
  canvas.drawDashedRule(y, insetPx);
  y += 10;

  const dateText = formatBusinessDate(doc.businessDate);
  const timeText = formatShiftTime(doc.timestampIso, "24h");
  drawPair(`Bill: ${doc.docNumber}`, `Counter: ${doc.terminalCode}`, true);
  drawPair(`Date: ${dateText} ${timeText}`, `Cashier: ${doc.cashierName}`);
  if (doc.customerName) {
    drawPair("Customer:", doc.customerName);
  }

  y += 4;
  canvas.drawDashedRule(y, insetPx);
  y += 10;

  if (doc.customSections && doc.customSections.length > 0) {
    for (const sec of doc.customSections) {
      canvas.drawText(sec.heading.toUpperCase(), insetPx, y, { scale, bold: true });
      y += lineH;
      for (const r of sec.rows) {
        drawPair(r.label, r.value);
      }
      y += 4;
      canvas.drawDashedRule(y, insetPx);
      y += 10;
    }
  } else {
    drawPair("ITEM", "AMOUNT", true);
    for (const l of doc.lines) {
      const qtyStr = formatQuantity(Quantity.fromMilli(l.qtyMilli));
      const rateStr = formatMoneyPlain(l.unitPricePaisa);
      const amtStr = formatMoneyPlain(l.lineTotalPaisa);
      canvas.drawText(l.receiptName.slice(0, charsPerLine), insetPx, y, { scale, bold: false });
      y += lineH;
      drawPair(`  ${qtyStr} ${l.unitName} x ${rateStr}`, amtStr);
      if (l.discountPaisa > 0n) {
        drawPair("  Discount", `-${formatMoneyPlain(l.discountPaisa)}`);
      }
    }

    y += 4;
    canvas.drawDashedRule(y, insetPx);
    y += 10;

    drawPair("Subtotal", formatMoneyPlain(doc.subtotalPaisa));
    if (doc.discountPaisa > 0n) {
      drawPair("Discount", `-${formatMoneyPlain(doc.discountPaisa)}`);
    }
    drawPair("Sales Tax", formatMoneyPlain(doc.taxPaisa));
    if (doc.roundingPaisa !== 0n) {
      drawPair("Cash Rounding", formatMoneyPlain(doc.roundingPaisa));
    }

    y += 4;
    canvas.drawSolidRule(y, 3, insetPx);
    y += 10;
    drawPair("TOTAL", formatMoneyPlain(doc.totalPaisa), true, width <= 384 ? 2 : 2);
    y += 2;
    canvas.drawSolidRule(y, 3, insetPx);
    y += 10;

    for (const p of doc.payments) {
      const label = p.reference
        ? `${p.method.toUpperCase()} (${p.reference})`
        : p.method.toUpperCase();
      drawPair(label, formatMoneyPlain(p.tenderedPaisa));
    }
    if (doc.totalChangePaisa > 0n) {
      drawPair("CHANGE DUE", formatMoneyPlain(doc.totalChangePaisa), true);
    }
  }

  // FBR block (Blueprint 2.2 C2 & C3)
  if (doc.fbr.kind === "confirmed") {
    y += 6;
    canvas.drawDashedRule(y, insetPx);
    y += 10;
    if (doc.fbr.isSandboxTest) {
      drawCentered("[ TEST / SANDBOX ]", scale, true);
    }
    drawCentered(`FBR INV: ${doc.fbr.fiscalNumber}`, scale, true);
    const qr = encodeQrMatrix(doc.fbr.qrData);
    const qrPx = width <= 384 ? 3 : 4;
    const qrDim = canvas.drawQr(qr, Math.floor(width / 2), y + 4, qrPx);
    y += qrDim + 14;
  } else if (doc.fbr.kind === "offline_pending") {
    y += 6;
    canvas.drawSolidRule(y, 2, insetPx);
    y += 8;
    for (const l of wrapText(doc.fbr.noteEn, charsPerLine)) {
      drawCentered(l, scale, true);
    }
    canvas.drawSolidRule(y, 2, insetPx);
    y += 10;
  }

  // Footer + Code 128B bill barcode
  y += 4;
  canvas.drawDashedRule(y, insetPx);
  y += 10;
  for (const fl of wrapText(doc.footerEn, charsPerLine)) {
    drawCentered(fl, scale);
  }

  y += 8;
  const code128 = encodeCode128B(doc.barcodeValue);
  canvas.drawCode128(code128, Math.floor(width / 2), y, 48);
  y += 54;
  drawCentered(doc.barcodeValue, scale);
  y += 14;

  // Crop canvas tightly to final y
  const finalH = Math.min(canvas.height, y);
  const cropped = new MonochromeBitmap(width, finalH);
  cropped.pixels.set(canvas.pixels.subarray(0, width * finalH));
  return cropped;
}

/**
 * Renders an exact-width (384px for 58mm, 576px for 80mm) receipt HTML fragment using locally
 * bundled Noto Naskh Arabic (RTL Urdu) & IBM Plex Sans/Mono fonts (zero external resources).
 * Used for live Diagnostics preview, Chromium/Electron shaped-Urdu raster capture, and Playwright golden tests.
 */
export function renderReceiptToHtml(doc: ReceiptDocument, profile: PrinterProfileSpec): string {
  const isUr = doc.language === "ur";
  const isBilingual = doc.language === "bilingual";
  const dir = isUr ? "rtl" : "ltr";
  const dateText = formatBusinessDate(doc.businessDate);
  const timeText = formatShiftTime(doc.timestampIso, "24h");
  const code128Svg = code128ToSvg(encodeCode128B(doc.barcodeValue), 44);
  const qrSvg =
    doc.fbr.kind === "confirmed" ? qrMatrixToSvg(encodeQrMatrix(doc.fbr.qrData), 132) : "";

  const labels = isUr
    ? {
        bill: "بل نمبر",
        counter: "کاؤنٹر",
        date: "تاریخ",
        cashier: "کیشیئر",
        customer: "گاہک",
        item: "آئٹم",
        qty: "تعداد",
        amount: "رقم",
        subtotal: "ذیلی کل",
        discount: "رعایت",
        tax: "سیلز ٹیکس",
        rounding: "راؤنڈنگ",
        total: "کل رقم",
        change: "بقایا واپسی",
        reprint: "دوبارہ پرنٹ کاپی",
        test: "پرنٹر ٹیسٹ رسید",
        fbrInv: "ایف بی آر انوائس نمبر",
      }
    : {
        bill: "Bill No",
        counter: "Counter",
        date: "Date",
        cashier: "Cashier",
        customer: "Customer",
        item: "Item",
        qty: "Qty",
        amount: "Amount",
        subtotal: "Subtotal",
        discount: "Discount",
        tax: "Sales Tax",
        rounding: "Cash Rounding",
        total: "TOTAL",
        change: "Change Due",
        reprint: "REPRINT COPY",
        test: "PRINTER DIAGNOSTIC TEST",
        fbrInv: "FBR Invoice No",
      };

  const rowsHtml =
    doc.customSections && doc.customSections.length > 0
      ? doc.customSections
          .map(
            (sec) => `
          <div class="rcpt-sec-head">${escapeHtml(sec.heading)}</div>
          ${sec.rows
            .map(
              (r) =>
                `<div class="rcpt-kv"><span>${escapeHtml(r.label)}</span><bdi dir="ltr" class="rcpt-num">${escapeHtml(r.value)}</bdi></div>`,
            )
            .join("")}
          <hr class="rcpt-rule" />`,
          )
          .join("")
      : `
        <table class="rcpt-table">
          <thead>
            <tr>
              <th>${escapeHtml(labels.item)}</th>
              <th class="rcpt-num-col">${escapeHtml(labels.qty)}</th>
              <th class="rcpt-num-col">${escapeHtml(labels.amount)}</th>
            </tr>
          </thead>
          <tbody>
            ${doc.lines
              .map((l) => {
                const primaryName = isUr && l.nameUr.trim() ? l.nameUr : l.nameEn;
                const secondaryName = isBilingual && l.nameUr.trim() ? l.nameUr : "";
                const qtyStr = `${formatQuantity(Quantity.fromMilli(l.qtyMilli))} ${l.unitName}`;
                return `<tr>
                  <td>
                    <div class="rcpt-item-name">${escapeHtml(primaryName)}</div>
                    ${secondaryName ? `<div class="rcpt-item-ur" dir="rtl">${escapeHtml(secondaryName)}</div>` : ""}
                    <div class="rcpt-item-sub"><bdi dir="ltr">${escapeHtml(formatMoneyPlain(l.unitPricePaisa))}</bdi>${l.discountPaisa > 0n ? ` · <bdi dir="ltr">-${escapeHtml(formatMoneyPlain(l.discountPaisa))}</bdi>` : ""}</div>
                  </td>
                  <td class="rcpt-num-col"><bdi dir="ltr">${escapeHtml(qtyStr)}</bdi></td>
                  <td class="rcpt-num-col"><bdi dir="ltr">${escapeHtml(formatMoneyPlain(l.lineTotalPaisa))}</bdi></td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
        <hr class="rcpt-rule" />
        <div class="rcpt-kv"><span>${escapeHtml(labels.subtotal)}</span><bdi dir="ltr" class="rcpt-num">${escapeHtml(formatMoneyPlain(doc.subtotalPaisa))}</bdi></div>
        ${
          doc.discountPaisa > 0n
            ? `<div class="rcpt-kv"><span>${escapeHtml(labels.discount)}</span><bdi dir="ltr" class="rcpt-num">-${escapeHtml(formatMoneyPlain(doc.discountPaisa))}</bdi></div>`
            : ""
        }
        <div class="rcpt-kv"><span>${escapeHtml(labels.tax)}</span><bdi dir="ltr" class="rcpt-num">${escapeHtml(formatMoneyPlain(doc.taxPaisa))}</bdi></div>
        ${
          doc.roundingPaisa !== 0n
            ? `<div class="rcpt-kv"><span>${escapeHtml(labels.rounding)}</span><bdi dir="ltr" class="rcpt-num">${escapeHtml(formatMoneyPlain(doc.roundingPaisa))}</bdi></div>`
            : ""
        }
        <div class="rcpt-total-box">
          <span>${escapeHtml(labels.total)}</span>
          <bdi dir="ltr" class="rcpt-total-val">${escapeHtml(formatMoneyPlain(doc.totalPaisa))}</bdi>
        </div>
        ${doc.payments
          .map(
            (p) =>
              `<div class="rcpt-kv"><span>${escapeHtml(p.method.toUpperCase())}${p.reference ? ` (${escapeHtml(p.reference)})` : ""}</span><bdi dir="ltr" class="rcpt-num">${escapeHtml(formatMoneyPlain(p.tenderedPaisa))}</bdi></div>`,
          )
          .join("")}
        ${
          doc.totalChangePaisa > 0n
            ? `<div class="rcpt-kv rcpt-bold"><span>${escapeHtml(labels.change)}</span><bdi dir="ltr" class="rcpt-num">${escapeHtml(formatMoneyPlain(doc.totalChangePaisa))}</bdi></div>`
            : ""
        }`;

  const fbrHtml =
    doc.fbr.kind === "confirmed"
      ? `<hr class="rcpt-rule" />
         <div class="rcpt-fbr">
           ${doc.fbr.isSandboxTest ? `<div class="rcpt-badge">TEST / SANDBOX</div>` : ""}
           <div class="rcpt-bold">${escapeHtml(labels.fbrInv)}: <bdi dir="ltr">${escapeHtml(doc.fbr.fiscalNumber)}</bdi></div>
           <div class="rcpt-qr">${qrSvg}</div>
         </div>`
      : doc.fbr.kind === "offline_pending"
        ? `<hr class="rcpt-rule" />
           <div class="rcpt-offline-box">
             ${doc.fbr.isSandboxTest ? `<div class="rcpt-badge">TEST / SANDBOX</div>` : ""}
             <div>${escapeHtml(isUr ? doc.fbr.noteUr : doc.fbr.noteEn)}</div>
             ${isBilingual ? `<div dir="rtl">${escapeHtml(doc.fbr.noteUr)}</div>` : ""}
           </div>`
        : "";

  const shopHeading = isUr
    ? `<div class="rcpt-shop">${escapeHtml(doc.shopNameUr)}</div><div class="rcpt-shop-sub" dir="ltr">${escapeHtml(doc.shopNameEn)}</div>`
    : isBilingual
      ? `<div class="rcpt-shop">${escapeHtml(doc.shopNameEn)}</div><div class="rcpt-shop-ur" dir="rtl">${escapeHtml(doc.shopNameUr)}</div>`
      : `<div class="rcpt-shop">${escapeHtml(doc.shopNameEn)}</div>`;

  const footerText = isUr ? doc.footerUr : doc.footerEn;

  return `<article class="rcpt-paper" dir="${dir}" lang="${isUr ? "ur" : "en"}" data-width-mm="${profile.paperWidthMm}" style="width:${profile.widthDots}px">
    <header class="rcpt-header">
      ${shopHeading}
      <div class="rcpt-meta-line">${escapeHtml(doc.addressLine)}</div>
      <div class="rcpt-meta-line"><bdi dir="ltr">${escapeHtml(doc.phone)}</bdi></div>
      <div class="rcpt-meta-line"><bdi dir="ltr">NTN: ${escapeHtml(doc.ntn)} · STRN: ${escapeHtml(doc.strn)}</bdi></div>
      ${doc.isReprint ? `<div class="rcpt-badge">${escapeHtml(labels.reprint)}</div>` : ""}
      ${doc.docType === "test" ? `<div class="rcpt-badge">${escapeHtml(labels.test)}</div>` : ""}
    </header>
    <hr class="rcpt-rule" />
    <div class="rcpt-kv"><span>${escapeHtml(labels.bill)}</span><bdi dir="ltr" class="rcpt-num rcpt-bold">${escapeHtml(doc.docNumber)}</bdi></div>
    <div class="rcpt-kv"><span>${escapeHtml(labels.counter)}</span><bdi dir="ltr" class="rcpt-num">${escapeHtml(doc.terminalCode)}</bdi></div>
    <div class="rcpt-kv"><span>${escapeHtml(labels.date)}</span><bdi dir="ltr" class="rcpt-num">${escapeHtml(dateText)} ${escapeHtml(timeText)}</bdi></div>
    <div class="rcpt-kv"><span>${escapeHtml(labels.cashier)}</span><span>${escapeHtml(doc.cashierName)}</span></div>
    ${doc.customerName ? `<div class="rcpt-kv"><span>${escapeHtml(labels.customer)}</span><span>${escapeHtml(doc.customerName)}</span></div>` : ""}
    <hr class="rcpt-rule" />
    ${rowsHtml}
    ${fbrHtml}
    <hr class="rcpt-rule" />
    <footer class="rcpt-footer">
      <div>${escapeHtml(footerText)}</div>
      ${isBilingual ? `<div dir="rtl" class="rcpt-footer-ur">${escapeHtml(doc.footerUr)}</div>` : ""}
      <div class="rcpt-barcode">${code128Svg}</div>
      <div class="rcpt-barcode-text" dir="ltr">${escapeHtml(doc.barcodeValue)}</div>
    </footer>
  </article>`;
}
