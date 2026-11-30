/**
 * Durable SQLite-backed print queue service (Blueprint M13 & 8.2 Scenario 6).
 *
 * Invariants:
 * - Printing NEVER executes inside SalesService.finalizeBill transactions (AGENTS.md Rule 9).
 * - Every print attempt is recorded in SQLite print_jobs BEFORE contacting the printer.
 * - Unplugged / paper-out / offline printers leave the job in FAILED status with a calm,
 *   actionable message so checkout stays completely unblocked and retrying prints the exact
 *   stored receipt document.
 */
import { generateUuidV7, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, type Clock } from "@mart-pos/domain";
import type { AuditService } from "../services/audit-service.js";
import {
  buildDrawerKickCommand,
  buildEscPosRasterPayload,
  buildEscPosTextPayload,
} from "./escpos.js";
import {
  resolveEffectiveProfile,
  type PaperWidthMm,
  type PrinterConfig,
  type ReceiptLanguage,
  type ReceiptRenderMode,
} from "./printer-profiles.js";
import {
  createPrinterTransport,
  PrinterTransportError,
  type FakePrinter,
  type PrinterTransport,
} from "./printer-transport.js";
import {
  buildDiagnosticTestReceipt,
  buildSaleReceiptDocument,
  renderReceiptToBitmap,
  renderReceiptToHtml,
  renderReceiptToTextLines,
  serializeReceiptDocument,
  type ReceiptDocument,
} from "./receipt-renderer.js";

export type PrintJobStatus = "QUEUED" | "PRINTING" | "PRINTED" | "FAILED";

export interface PrintJobRecord {
  readonly id: string;
  readonly docType: ReceiptDocument["docType"];
  readonly docId: string;
  readonly docNumber: string;
  readonly renderMode: ReceiptRenderMode;
  readonly paperWidthMm: PaperWidthMm;
  readonly copies: number;
  readonly language: ReceiptLanguage;
  readonly openDrawer: boolean;
  readonly status: PrintJobStatus;
  readonly attempts: number;
  readonly lastErrorCode: string | null;
  readonly lastError: string | null;
  readonly printedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PrintExecutionOutcome {
  readonly job: PrintJobRecord;
  readonly printed: boolean;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

const RETRY_BACKOFF_MS = 15_000;

interface PrintJobRow {
  id: string;
  doc_type: ReceiptDocument["docType"];
  doc_id: string;
  doc_number: string;
  render_mode: ReceiptRenderMode;
  paper_width_mm: number;
  copies: number;
  language: ReceiptLanguage;
  open_drawer: number;
  payload_json: string;
  status: PrintJobStatus;
  attempts: number;
  last_error_code: string | null;
  last_error: string | null;
  printed_at: string | null;
  created_at: string;
  updated_at: string;
}

function rowToRecord(row: PrintJobRow): PrintJobRecord {
  return {
    id: row.id,
    docType: row.doc_type,
    docId: row.doc_id,
    docNumber: row.doc_number,
    renderMode: row.render_mode,
    paperWidthMm: row.paper_width_mm === 58 ? 58 : 80,
    copies: row.copies,
    language: row.language,
    openDrawer: row.open_drawer === 1,
    status: row.status,
    attempts: row.attempts,
    lastErrorCode: row.last_error_code,
    lastError: row.last_error,
    printedAt: row.printed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function deserializeReceiptDocument(json: string): ReceiptDocument {
  const raw = JSON.parse(json) as Record<string, unknown>;
  const toBi = (v: unknown): bigint => BigInt(String(v ?? "0"));
  const linesRaw = (raw["lines"] as Record<string, unknown>[] | undefined) ?? [];
  const paymentsRaw = (raw["payments"] as Record<string, unknown>[] | undefined) ?? [];
  return {
    ...(raw as unknown as ReceiptDocument),
    subtotalPaisa: toBi(raw["subtotalPaisa"]),
    discountPaisa: toBi(raw["discountPaisa"]),
    taxPaisa: toBi(raw["taxPaisa"]),
    roundingPaisa: toBi(raw["roundingPaisa"]),
    totalPaisa: toBi(raw["totalPaisa"]),
    totalTenderedPaisa: toBi(raw["totalTenderedPaisa"]),
    totalChangePaisa: toBi(raw["totalChangePaisa"]),
    lines: linesRaw.map((l) => ({
      ...(l as unknown as ReceiptDocument["lines"][number]),
      qtyMilli: toBi(l["qtyMilli"]),
      unitPricePaisa: toBi(l["unitPricePaisa"]),
      discountPaisa: toBi(l["discountPaisa"]),
      taxPaisa: toBi(l["taxPaisa"]),
      lineTotalPaisa: toBi(l["lineTotalPaisa"]),
    })),
    payments: paymentsRaw.map((p) => ({
      ...(p as unknown as ReceiptDocument["payments"][number]),
      amountPaisa: toBi(p["amountPaisa"]),
      tenderedPaisa: toBi(p["tenderedPaisa"]),
      changePaisa: toBi(p["changePaisa"]),
    })),
  };
}

export class PrintQueueService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly tenantId: string,
    private readonly branchId: string,
    private readonly terminalCode: string,
    private readonly getConfig: () => PrinterConfig,
    private readonly fakePrinter: FakePrinter,
  ) {}

  private resolveTransport(): PrinterTransport {
    return createPrinterTransport(this.getConfig(), this.fakePrinter);
  }

  public enqueueDocument(
    doc: ReceiptDocument,
    options: {
      readonly openDrawer?: boolean;
      readonly copies?: number;
      readonly renderMode?: ReceiptRenderMode;
      readonly paperWidthMm?: PaperWidthMm;
    } = {},
  ): PrintJobRecord {
    const config = this.getConfig();
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const renderMode: ReceiptRenderMode =
      options.renderMode ?? (doc.language === "en" ? config.renderMode : "raster");
    const paperWidthMm: PaperWidthMm = options.paperWidthMm ?? config.paperWidthMm;
    const copies = Math.max(1, Math.min(5, options.copies ?? config.copies));
    const openDrawer = options.openDrawer ? 1 : 0;

    this.conn.raw
      .prepare(
        `INSERT INTO print_jobs (
          id, tenant_id, branch_id, terminal_code, doc_type, doc_id, doc_number,
          render_mode, paper_width_mm, copies, language, open_drawer, payload_json,
          status, attempts, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', 0, ?, ?)`,
      )
      .run(
        id,
        this.tenantId,
        this.branchId,
        this.terminalCode,
        doc.docType,
        doc.docId,
        doc.docNumber,
        renderMode,
        paperWidthMm,
        copies,
        doc.language,
        openDrawer,
        serializeReceiptDocument(doc),
        now,
        now,
      );

    const created = this.getJobById(id);
    if (!created) {
      throw new DomainError("PRINT_JOB_NOT_FOUND", "Created print job could not be reloaded.");
    }
    return created;
  }

  public getJobById(jobId: string): PrintJobRecord | undefined {
    const row = this.conn.raw
      .prepare(
        `SELECT id, doc_type, doc_id, doc_number, render_mode, paper_width_mm, copies,
                language, open_drawer, payload_json, status, attempts, last_error_code,
                last_error, printed_at, created_at, updated_at
         FROM print_jobs
         WHERE tenant_id = ? AND id = ?`,
      )
      .get(this.tenantId, jobId) as unknown as PrintJobRow | undefined;
    return row ? rowToRecord(row) : undefined;
  }

  public listJobs(limit = 40): PrintJobRecord[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, doc_type, doc_id, doc_number, render_mode, paper_width_mm, copies,
                language, open_drawer, payload_json, status, attempts, last_error_code,
                last_error, printed_at, created_at, updated_at
         FROM print_jobs
         WHERE tenant_id = ? AND branch_id = ? AND terminal_code = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(this.tenantId, this.branchId, this.terminalCode, limit) as unknown as PrintJobRow[];
    return rows.map(rowToRecord);
  }

  public async processJob(jobId: string): Promise<PrintExecutionOutcome> {
    const row = this.conn.raw
      .prepare(
        `SELECT id, doc_type, doc_id, doc_number, render_mode, paper_width_mm, copies,
                language, open_drawer, payload_json, status, attempts, last_error_code,
                last_error, printed_at, created_at, updated_at
         FROM print_jobs
         WHERE tenant_id = ? AND id = ?`,
      )
      .get(this.tenantId, jobId) as unknown as PrintJobRow | undefined;

    if (!row) {
      throw new DomainError("PRINT_JOB_NOT_FOUND", "Print job was not found in the local queue.");
    }

    const nextAttempt = row.attempts + 1;
    const config = this.getConfig();
    const effectiveConfig: PrinterConfig = {
      ...config,
      paperWidthMm: row.paper_width_mm === 58 ? 58 : 80,
      renderMode: row.render_mode,
      language: row.language,
    };
    const profile = resolveEffectiveProfile(effectiveConfig);
    const doc = deserializeReceiptDocument(row.payload_json);

    let escPosBytes: Uint8Array;
    if (row.render_mode === "text" && doc.language === "en") {
      const rendered = renderReceiptToTextLines(doc, profile);
      escPosBytes = buildEscPosTextPayload(rendered.lines, profile, {
        qrData: rendered.qrData,
        barcodeCode128: rendered.barcodeCode128,
        openDrawer: row.open_drawer === 1,
        cut: true,
        copies: row.copies,
      });
    } else {
      const bitmap = renderReceiptToBitmap(doc, profile);
      escPosBytes = buildEscPosRasterPayload(bitmap, profile, {
        openDrawer: row.open_drawer === 1,
        cut: true,
        copies: row.copies,
      });
    }

    const transport = this.resolveTransport();
    try {
      await transport.write(escPosBytes, { jobId, docNumber: row.doc_number });
      const doneIso = this.clock.nowUtcIso();
      this.conn.raw
        .prepare(
          `UPDATE print_jobs
           SET status = 'PRINTED', attempts = ?, last_error_code = NULL, last_error = NULL,
               next_retry_at = NULL, printed_at = ?, updated_at = ?
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(nextAttempt, doneIso, doneIso, this.tenantId, jobId);

      const updated = this.getJobById(jobId);
      if (!updated) {
        throw new DomainError("PRINT_JOB_NOT_FOUND", "Print job could not be reloaded.");
      }
      return { job: updated, printed: true, errorCode: null, errorMessage: null };
    } catch (err) {
      const errCode = err instanceof PrinterTransportError ? err.code : "PRINTER_IO_ERROR";
      const errMsg =
        err instanceof Error
          ? err.message
          : "Receipt printer did not respond. Check the cable and paper, then retry.";
      const failIso = this.clock.nowUtcIso();
      const nextRetryIso = String(this.clock.nowEpochMs() + RETRY_BACKOFF_MS);
      this.conn.raw
        .prepare(
          `UPDATE print_jobs
           SET status = 'FAILED', attempts = ?, last_error_code = ?, last_error = ?,
               next_retry_at = ?, updated_at = ?
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(nextAttempt, errCode, errMsg, nextRetryIso, failIso, this.tenantId, jobId);

      const updated = this.getJobById(jobId);
      if (!updated) {
        throw new DomainError("PRINT_JOB_NOT_FOUND", "Print job could not be reloaded.");
      }
      return { job: updated, printed: false, errorCode: errCode, errorMessage: errMsg };
    }
  }

  public async enqueueAndPrintSale(
    saleId: string,
    options: {
      readonly openDrawer?: boolean;
      readonly isReprint?: boolean;
      readonly language?: ReceiptLanguage;
      readonly actorId?: string;
    } = {},
  ): Promise<PrintExecutionOutcome> {
    const config = this.getConfig();
    const doc = buildSaleReceiptDocument(this.conn, this.tenantId, saleId, config, {
      ...(options.language ? { language: options.language } : {}),
      isReprint: options.isReprint ?? false,
    });
    const renderMode: ReceiptRenderMode = doc.language === "en" ? config.renderMode : "raster";
    const paperWidthMm: PaperWidthMm = config.paperWidthMm;
    const copies = Math.max(1, Math.min(5, options.isReprint ? 1 : config.copies));
    const openDrawer = options.openDrawer ? 1 : 0;
    const jobId = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();

    const profile = resolveEffectiveProfile({
      ...config,
      paperWidthMm,
      renderMode,
      language: doc.language,
    });

    const escPosBytes =
      renderMode === "text" && doc.language === "en"
        ? (() => {
            const rendered = renderReceiptToTextLines(doc, profile);
            return buildEscPosTextPayload(rendered.lines, profile, {
              qrData: rendered.qrData,
              barcodeCode128: rendered.barcodeCode128,
              openDrawer: openDrawer === 1,
              cut: true,
              copies,
            });
          })()
        : buildEscPosRasterPayload(renderReceiptToBitmap(doc, profile), profile, {
            openDrawer: openDrawer === 1,
            cut: true,
            copies,
          });

    let status: PrintJobStatus = "PRINTED";
    let errCode: string | null = null;
    let errMsg: string | null = null;
    let nextRetryAt: string | null = null;
    let printedAt: string | null = null;

    try {
      await this.resolveTransport().write(escPosBytes, { jobId, docNumber: doc.docNumber });
      printedAt = this.clock.nowUtcIso();
    } catch (err) {
      status = "FAILED";
      errCode = err instanceof PrinterTransportError ? err.code : "PRINTER_IO_ERROR";
      errMsg =
        err instanceof Error
          ? err.message
          : "Receipt printer did not respond. Check the cable and paper, then retry.";
      nextRetryAt = String(this.clock.nowEpochMs() + RETRY_BACKOFF_MS);
    }

    const doneIso = this.clock.nowUtcIso();
    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO print_jobs (
            id, tenant_id, branch_id, terminal_code, doc_type, doc_id, doc_number,
            render_mode, paper_width_mm, copies, language, open_drawer, payload_json,
            status, attempts, last_error_code, last_error, next_retry_at, printed_at,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          jobId,
          this.tenantId,
          this.branchId,
          this.terminalCode,
          doc.docType,
          doc.docId,
          doc.docNumber,
          renderMode,
          paperWidthMm,
          copies,
          doc.language,
          openDrawer,
          serializeReceiptDocument(doc),
          status,
          errCode,
          errMsg,
          nextRetryAt,
          printedAt,
          now,
          doneIso,
        );

      if (options.isReprint && options.actorId) {
        this.audit.record({
          actorId: options.actorId,
          action: "RECEIPT_REPRINT",
          entity: "sale",
          entityId: saleId,
          after: { jobId, docNumber: doc.docNumber },
        });
      }
    });

    const record: PrintJobRecord = {
      id: jobId,
      docType: doc.docType,
      docId: doc.docId,
      docNumber: doc.docNumber,
      renderMode,
      paperWidthMm,
      copies,
      language: doc.language,
      openDrawer: openDrawer === 1,
      status,
      attempts: 1,
      lastErrorCode: errCode,
      lastError: errMsg,
      printedAt,
      createdAt: now,
      updatedAt: doneIso,
    };

    return {
      job: record,
      printed: status === "PRINTED",
      errorCode: errCode,
      errorMessage: errMsg,
    };
  }

  public async printDiagnosticTest(language?: ReceiptLanguage): Promise<PrintExecutionOutcome> {
    const config = this.getConfig();
    const doc = buildDiagnosticTestReceipt(
      config,
      this.terminalCode,
      this.clock.todayBusinessDate(),
      this.clock.nowUtcIso(),
      language,
    );
    const job = this.enqueueDocument(doc, { openDrawer: false, copies: 1 });
    return this.processJob(job.id);
  }

  public async retryJob(jobId: string): Promise<PrintExecutionOutcome> {
    return this.processJob(jobId);
  }

  public async retryAllFailed(): Promise<PrintExecutionOutcome[]> {
    const failed = this.conn.raw
      .prepare(
        `SELECT id FROM print_jobs
         WHERE tenant_id = ? AND branch_id = ? AND terminal_code = ?
           AND status IN ('QUEUED', 'FAILED')
         ORDER BY created_at ASC`,
      )
      .all(this.tenantId, this.branchId, this.terminalCode) as { id: string }[];

    const results: PrintExecutionOutcome[] = [];
    for (const row of failed) {
      results.push(await this.processJob(row.id));
    }
    return results;
  }

  public async kickDrawer(
    actorId: string,
    reason: string,
  ): Promise<{
    readonly kicked: boolean;
    readonly errorMessage: string | null;
  }> {
    const profile = resolveEffectiveProfile(this.getConfig());
    const cmd = buildDrawerKickCommand(profile);
    const transport = this.resolveTransport();
    try {
      await transport.write(cmd, { docNumber: "DRAWER_KICK" });
      this.audit.record({
        actorId,
        action: "CASH_DRAWER_KICK",
        entity: "cash_drawer",
        entityId: this.terminalCode,
        reason,
      });
      return { kicked: true, errorMessage: null };
    } catch (err) {
      return {
        kicked: false,
        errorMessage:
          err instanceof Error
            ? err.message
            : "Cash drawer pulse could not be delivered. Check RJ11 cable to printer.",
      };
    }
  }

  public renderPreviewHtml(options: {
    readonly saleId?: string | null;
    readonly language?: ReceiptLanguage;
    readonly paperWidthMm?: PaperWidthMm;
  }): { readonly html: string; readonly docNumber: string; readonly widthDots: number } {
    const config = this.getConfig();
    const effectiveConfig: PrinterConfig = {
      ...config,
      ...(options.paperWidthMm ? { paperWidthMm: options.paperWidthMm } : {}),
      ...(options.language ? { language: options.language } : {}),
    };
    const profile = resolveEffectiveProfile(effectiveConfig);
    const doc = options.saleId
      ? buildSaleReceiptDocument(this.conn, this.tenantId, options.saleId, effectiveConfig, {
          ...(options.language ? { language: options.language } : {}),
        })
      : buildDiagnosticTestReceipt(
          effectiveConfig,
          this.terminalCode,
          this.clock.todayBusinessDate(),
          this.clock.nowUtcIso(),
          options.language,
        );
    return {
      html: renderReceiptToHtml(doc, profile),
      docNumber: doc.docNumber,
      widthDots: profile.widthDots,
    };
  }
}
