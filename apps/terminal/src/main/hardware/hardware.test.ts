import { createServer } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openLocalDatabase, runMigrations, verifyHashChain } from "@mart-pos/db";
import { FakeClock } from "@mart-pos/testing";
import { CheckoutController } from "../services/checkout-controller.js";
import {
  buildEscPosRasterPayload,
  buildEscPosTextPayload,
  buildSaleReceiptDocument,
  DEFAULT_PRINTER_CONFIG,
  encodeCode128B,
  encodeQrMatrix,
  FakePrinter,
  inspectEscPosBuffer,
  LanPrinterTransport,
  PRINTER_PROFILES,
  renderReceiptToBitmap,
  renderReceiptToHtml,
  renderReceiptToTextLines,
  resolveEffectiveProfile,
} from "./index.js";

const tempDirs: string[] = [];

function createTempDb(): { dir: string; dbPath: string; backupDir: string } {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-1c-"));
  tempDirs.push(dir);
  return { dir, dbPath: join(dir, "shop.sqlite"), backupDir: join(dir, "backups") };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 1C Receipts, ESC/POS, Barcodes, Print Queue & Hardware Diagnostics (M13, 7.10, C2/C3, Scenario 6)", () => {
  it("encodes valid ISO Code 128B barcodes and QR matrices with finder patterns", () => {
    const c128 = encodeCode128B("T01-2611-000001");
    expect(c128.modules.length).toBeGreaterThan(100);
    // Quiet zones of 10 zeros at start and end
    for (let i = 0; i < 10; i += 1) {
      expect(c128.modules[i]).toBe(0);
      expect(c128.modules[c128.modules.length - 1 - i]).toBe(0);
    }

    const qr = encodeQrMatrix("FBR:1234567890|INV:T01-2611-000001|TOT:68000");
    expect(qr.size).toBeGreaterThanOrEqual(25);
    // Verify top-left 7x7 finder border is solid dark
    for (let i = 0; i < 7; i += 1) {
      expect(qr.modules[0 * qr.size + i]).toBe(1);
      expect(qr.modules[6 * qr.size + i]).toBe(1);
      expect(qr.modules[i * qr.size + 0]).toBe(1);
      expect(qr.modules[i * qr.size + 6]).toBe(1);
    }
    // Center 3x3 finder block
    expect(qr.modules[3 * qr.size + 3]).toBe(1);
  });

  it("produces deterministic 80mm (576px) and 58mm (384px) raster PNGs and valid ESC/POS GS v 0 frames across printer profiles", () => {
    const { dbPath, backupDir } = createTempDb();
    const clock = new FakeClock("2026-11-30T06:00:00.000Z");
    const conn = openLocalDatabase(dbPath);
    runMigrations(conn, { clock, backupDir });
    const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
    const boot = ctrl.getBootstrapState();
    const item = ctrl.lookupBarcode("8961000000002");
    expect(item.kind).toBe("found");
    if (item.kind !== "found") return;

    const sale = ctrl.finalizeBill({
      draftId: "draft-golden-1",
      shiftId: boot.shift.id,
      cashierId: boot.cashier.userId,
      customerId: null,
      billDiscountPaisa: 0n,
      lines: [
        {
          itemId: item.item.id,
          unitId: item.unit.id,
          batchId: null,
          qtyMilli: 2_000n,
          unitPricePaisa: item.effectivePricePaisa,
          lineDiscountPaisa: 0n,
        },
      ],
      payments: [
        {
          method: "cash",
          amountPaisa: 104_000n,
          tenderedPaisa: 150_000n,
          changePaisa: 46_000n,
          reference: null,
        },
      ],
    });

    // 80mm raster golden determinism
    const cfg80 = { ...DEFAULT_PRINTER_CONFIG, paperWidthMm: 80 as const };
    const doc80 = buildSaleReceiptDocument(conn, boot.tenantId, sale.id, cfg80);
    const prof80 = resolveEffectiveProfile(cfg80);
    const bmp80A = renderReceiptToBitmap(doc80, prof80);
    const bmp80B = renderReceiptToBitmap(doc80, prof80);
    expect(bmp80A.width).toBe(576);
    expect(bmp80A.height).toBeGreaterThan(300);
    expect(bmp80A.countBlackPixels()).toBeGreaterThan(2000);
    expect(bmp80A.sha256()).toBe(bmp80B.sha256());

    const png80 = bmp80A.toPngBuffer();
    // Valid PNG magic header
    expect(png80.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    // Save deterministic raster golden artifact for visual inspection
    writeFileSync(
      resolve(import.meta.dirname, "../../../../../docs/reviews/1c-receipt-raster-80mm.png"),
      png80,
    );

    // 58mm raster
    const cfg58 = {
      ...DEFAULT_PRINTER_CONFIG,
      profileId: "generic_58mm" as const,
      paperWidthMm: 58 as const,
    };
    const bmp58 = renderReceiptToBitmap(doc80, resolveEffectiveProfile(cfg58));
    expect(bmp58.width).toBe(384);
    expect(bmp58.countBlackPixels()).toBeGreaterThan(1000);

    // Verify ESC/POS frames across all configured model presets
    for (const profileId of Object.keys(PRINTER_PROFILES) as (keyof typeof PRINTER_PROFILES)[]) {
      const profile = PRINTER_PROFILES[profileId];
      const bmp = renderReceiptToBitmap(doc80, profile);
      const rasterBytes = buildEscPosRasterPayload(bmp, profile, { openDrawer: true, cut: true });
      const info = inspectEscPosBuffer(rasterBytes);
      expect(info.hasInit).toBe(true);
      expect(info.rasterBands).toBeGreaterThanOrEqual(1);
      expect(info.hasCut).toBe(true);
      expect(info.hasDrawerKick).toBe(true);

      const textSpec = renderReceiptToTextLines(doc80, profile);
      const textBytes = buildEscPosTextPayload(textSpec.lines, profile, {
        barcodeCode128: textSpec.barcodeCode128,
        qrData: textSpec.qrData,
        openDrawer: true,
        cut: true,
      });
      const textInfo = inspectEscPosBuffer(textBytes);
      expect(textInfo.hasInit).toBe(true);
      expect(textInfo.hasCut).toBe(true);
      expect(textInfo.hasDrawerKick).toBe(true);
    }

    // Verify Urdu & Bilingual HTML receipt renderers include RTL direction and stored totals
    const htmlUr = renderReceiptToHtml({ ...doc80, language: "ur" }, prof80);
    expect(htmlUr).toContain('dir="rtl"');
    expect(htmlUr).toContain("المدینہ سپر مارٹ");
    expect(htmlUr).toContain("1,040.00");
    expect(htmlUr).toContain("T01-2611-000001");

    conn.close();
  });

  it("enforces mandatory Blueprint 2.2 (C2 & C3) FBR receipt compliance guard", () => {
    const { dbPath, backupDir } = createTempDb();
    const clock = new FakeClock("2026-11-30T06:10:00.000Z");
    const conn = openLocalDatabase(dbPath);
    runMigrations(conn, { clock, backupDir });
    const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
    const boot = ctrl.getBootstrapState();
    const item = ctrl.lookupBarcode("8961000000001");
    expect(item.kind).toBe("found");
    if (item.kind !== "found") return;

    const sale = ctrl.finalizeBill({
      draftId: "draft-fbr-guard-1",
      shiftId: boot.shift.id,
      cashierId: boot.cashier.userId,
      customerId: null,
      billDiscountPaisa: 0n,
      lines: [
        {
          itemId: item.item.id,
          unitId: item.unit.id,
          batchId: null,
          qtyMilli: 1_000n,
          unitPricePaisa: 34_000n,
          lineDiscountPaisa: 0n,
        },
      ],
      payments: [
        {
          method: "cash",
          amountPaisa: 34_000n,
          tenderedPaisa: 34_000n,
          changePaisa: 0n,
          reference: null,
        },
      ],
    });

    const fbrCfg = { ...DEFAULT_PRINTER_CONFIG, fbrRequired: true, fbrSandboxTest: true };

    // 1. fiscal_state='NONE' on FBR-required shop MUST block printing a normal-looking final receipt (C2/C3)
    expect(() => buildSaleReceiptDocument(conn, boot.tenantId, sale.id, fbrCfg)).toThrow(
      /FBR fiscal number or explicit offline status is required/i,
    );

    // 2. fiscal_state='OFFLINE_PENDING' prints explicit OFFLINE marker (allowed update on fiscal_state only!)
    conn.raw.prepare("UPDATE sales SET fiscal_state = 'OFFLINE_PENDING' WHERE id = ?").run(sale.id);
    const offlineDoc = buildSaleReceiptDocument(conn, boot.tenantId, sale.id, fbrCfg);
    expect(offlineDoc.fbr.kind).toBe("offline_pending");
    const offlineHtml = renderReceiptToHtml(offlineDoc, resolveEffectiveProfile(fbrCfg));
    expect(offlineHtml).toContain("OFFLINE RECEIPT - FBR REPORTING PENDING");

    // 3. fiscal_state='FBR_CONFIRMED' with fiscal_number prints FBR number + QR + TEST watermark
    conn.raw
      .prepare(
        "UPDATE sales SET fiscal_state = 'FBR_CONFIRMED', fiscal_number = 'FBR-2026-998877' WHERE id = ?",
      )
      .run(sale.id);
    const confirmedDoc = buildSaleReceiptDocument(conn, boot.tenantId, sale.id, fbrCfg);
    expect(confirmedDoc.fbr.kind).toBe("confirmed");
    const confirmedHtml = renderReceiptToHtml(confirmedDoc, resolveEffectiveProfile(fbrCfg));
    expect(confirmedHtml).toContain("FBR-2026-998877");
    expect(confirmedHtml).toContain("TEST / SANDBOX");
    expect(confirmedHtml).toContain("<svg");

    conn.close();
  });

  it("satisfies Blueprint 8.2 Scenario 6: printer unplugged at payment saves bill durably and retries cleanly upon reconnect", async () => {
    const { dbPath, backupDir } = createTempDb();
    const clock = new FakeClock("2026-11-30T06:20:00.000Z");
    const conn = openLocalDatabase(dbPath);
    runMigrations(conn, { clock, backupDir });
    const fakePrinter = new FakePrinter();
    const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
    const boot = ctrl.getBootstrapState();
    const item = ctrl.lookupBarcode("8961000000001");
    expect(item.kind).toBe("found");
    if (item.kind !== "found") return;

    // Unplug the receipt printer BEFORE finalizing payment
    ctrl.hardware.setSimulatedFault("unplugged");
    expect((await ctrl.hardware.getDiagnosticsState()).probe.online).toBe(false);

    const finalizeResp = (await ctrl.handleWireChannel("checkout:finalizeBill", {
      draftId: "draft-scenario-6",
      shiftId: boot.shift.id,
      cashierId: boot.cashier.userId,
      customerId: null,
      billDiscountPaisa: "0",
      lines: [
        {
          itemId: item.item.id,
          unitId: item.unit.id,
          batchId: null,
          qtyMilli: "2000",
          unitPricePaisa: "34000",
          lineDiscountPaisa: "0",
        },
      ],
      payments: [
        {
          method: "cash",
          amountPaisa: "68000",
          tenderedPaisa: "100000",
          changePaisa: "32000",
          reference: null,
        },
      ],
    })) as {
      id: string;
      number: string;
      totalPaisa: string;
      printJobId: string | null;
      printStatus: string;
      printError: string | null;
    };

    // Bill MUST be saved cleanly despite printer failure
    expect(finalizeResp.number).toBe("T01-2611-000001");
    expect(finalizeResp.totalPaisa).toBe("68000");
    expect(finalizeResp.printStatus).toBe("FAILED");
    expect(finalizeResp.printJobId).toBeTruthy();
    expect(finalizeResp.printError).toMatch(/unplugged/i);
    expect(verifyHashChain(ctrl.sales.getHashChainEntries()).valid).toBe(true);
    expect(ctrl.stock.reconcileAll()).toHaveLength(0);
    expect(ctrl.fakePrinter.getRecordedWrites()).toHaveLength(0);

    // Reconnect printer and retry queued print job
    ctrl.hardware.setSimulatedFault("ok");
    expect(finalizeResp.printJobId).not.toBeNull();
    const retryRes = await ctrl.printQueue.retryJob(finalizeResp.printJobId ?? "");
    expect(retryRes.printed).toBe(true);
    expect(retryRes.job.status).toBe("PRINTED");
    expect(retryRes.job.attempts).toBe(2);
    expect(ctrl.fakePrinter.getRecordedWrites()).toHaveLength(1);
    const written = ctrl.fakePrinter.getRecordedWrites()[0];
    expect(written).toBeDefined();
    if (!written) return;
    expect(written.docNumber).toBe("T01-2611-000001");
    expect(written.inspection.hasCut).toBe(true);
    expect(written.inspection.hasDrawerKick).toBe(true);

    // Reprint past receipt cleanly
    const reprintRes = await ctrl.printQueue.enqueueAndPrintSale(finalizeResp.id, {
      isReprint: true,
      actorId: boot.cashier.userId,
    });
    expect(reprintRes.printed).toBe(true);
    expect(ctrl.fakePrinter.getRecordedWrites()).toHaveLength(2);

    // Support bundle MUST contain ZERO sales or customer PII
    const bundle = await ctrl.hardware.generateSupportBundle();
    expect(bundle.includesSalesOrCustomerData).toBe(false);
    expect(bundle.database.integrityCheck).toBe("ok");
    const bundleText = JSON.stringify(bundle);
    expect(bundleText).not.toContain("Bilal Ahmed");
    expect(bundleText).not.toContain("0300-1234567");
    expect(bundleText).not.toContain("T01-2611-000001");

    void fakePrinter;
    conn.close();
  });

  it("delivers raw ESC/POS bytes over TCP to LanPrinterTransport", async () => {
    const received: Buffer[] = [];
    const server = createServer((socket) => {
      socket.on("data", (chunk) => {
        received.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk));
      });
    });
    await new Promise<void>((resolveListen) =>
      server.listen(0, "127.0.0.1", () => resolveListen()),
    );
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const transport = new LanPrinterTransport("127.0.0.1", port, 2000);
      const probe = await transport.probe();
      expect(probe.online).toBe(true);

      const sample = Uint8Array.from([0x1b, 0x40, 0x48, 0x49, 0x0a, 0x1d, 0x56, 0x42, 0x03]);
      await transport.write(sample);
      await new Promise((r) => setTimeout(r, 30));
      const all = Buffer.concat(received);
      expect(all.length).toBe(sample.length);
      expect(all[0]).toBe(0x1b);
    } finally {
      server.close();
    }
  });
});
