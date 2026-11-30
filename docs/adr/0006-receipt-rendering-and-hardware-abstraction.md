# ADR-0006: Receipt Rendering, ESC/POS Rasterization & Hardware Abstraction

- **Status:** Accepted
- **Date:** 2026-11-30
- **Phase:** `1C` (Receipts & Hardware)

## Context

Pakistani marts run 58 mm and 80 mm ESC/POS thermal receipt printers connected via USB, Serial COM, or LAN (TCP 9100), with RJ11 cash drawers and USB HID keyboard-wedge barcode scanners. Receipts must print Urdu (RTL) and English (LTR) identically to finalized screen/database totals, include QR codes and Code 128 barcodes for bill lookup, enforce Blueprint `2.2 (C2, C3)` FBR receipt compliance rules, and never block checkout when a printer is unplugged or out of paper (`8.2 Scenario 6`).

## Decisions

1. **Zero new third-party dependencies:** Implemented pure-TypeScript, deterministic ISO/IEC 15417 Code 128B (`barcodes.ts`), ISO/IEC 18004 QR Code (Versions 1–8, Byte mode, EC Level M, GF(256) Reed-Solomon), 1-bit monochrome bitmap + PNG encoder using built-in `node:zlib` (`bitmap.ts`), and ESC/POS `GS v 0` raster + fast text encoders (`escpos.ts`).
2. **Hardware Profile Presets:** Supported Generic 80 mm (`576` dots / `48` cols), Generic 58 mm (`384` dots / `32` cols), Epson TM-T82/TM-T88, Xprinter XP-80T/XP-Q200, and Black Copper BC-85AC (`printer-profiles.ts`), with `UsbPrinterTransport`, `SerialPrinterTransport`, `LanPrinterTransport` (TCP 9100), and `FakePrinter` (`printer-transport.ts`).
3. **Strict Post-Commit Durable Print Queue (`0003_print_queue_and_hardware.sql`):** `SalesService.finalizeBill` performs zero printer or drawer I/O. Printing executes strictly after SQLite commits, persisting every attempt to `print_jobs` (`PRINTED` or `FAILED` with error details) so unplugged/paper-out failures never block the counter and can be retried or reprinted cleanly.
4. **Mandatory FBR Receipt Guard (`C2/C3`):** When `fbrRequired=true`, `buildSaleReceiptDocument` blocks printing any normal-looking receipt unless `fiscal_state='FBR_CONFIRMED'` (with `fiscal_number` + QR + optional `TEST` watermark) or `OFFLINE_PENDING`/`FBR_RETRY` (printing an explicit offline marker).
5. **Shaped Urdu Receipt Preview & Zero-PII Support Bundle:** Exact-width (`384px` / `576px`) receipt HTML uses locally bundled `Noto Naskh Arabic` and `IBM Plex` fonts for genuine HarfBuzz Urdu RTL shaping, and `HardwareDiagnosticsService.generateSupportBundle()` emits device/DB health strictly excluding sales and customer PII.

## Consequences

- Zero native C++ addons or supply-chain packages added for Phase 1C.
- Deterministic monochrome PNG golden images and Playwright EN/UR thermal previews verify rendering regressions offline.
- Any real Windows thermal printer (USB share, COM port, or LAN TCP 9100) plugs directly into the verified transport seam without changing checkout or queue logic.
