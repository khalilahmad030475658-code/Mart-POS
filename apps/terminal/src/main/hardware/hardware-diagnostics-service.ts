/**
 * Hardware Diagnostics Service (Blueprint M13 & Owner Phase 1C Hardware Profile):
 * - Manages persisted printer/scanner settings in SQLite settings table.
 * - Probes configured printer transport, runs test print & drawer kick tests.
 * - Tests weighing scale EAN-13 barcodes.
 * - Generates a zero-PII JSON diagnostics support bundle (excludes all sales/customer data).
 */
import { arch, platform, release } from "node:os";
import { generateUuidV7, type LocalDatabaseConnection } from "@mart-pos/db";
import type { Clock } from "@mart-pos/domain";
import {
  DEFAULT_SCALE_BARCODE_CONFIG,
  parseScaleBarcode,
  type ScaleBarcodeConfig,
} from "../../renderer/lib/scanner.js";
import {
  DEFAULT_PRINTER_CONFIG,
  PRINTER_PROFILES,
  resolveEffectiveProfile,
  type PrinterConfig,
  type PrinterProfileSpec,
} from "./printer-profiles.js";
import {
  createPrinterTransport,
  type FakePrinter,
  type PrinterFaultMode,
  type PrinterProbeStatus,
} from "./printer-transport.js";
import type { PrintJobRecord, PrintQueueService } from "./print-queue-service.js";

const PRINTER_CONFIG_SETTING_KEY = "hardware.printer_config";

export interface HardwareDiagnosticsState {
  readonly config: PrinterConfig;
  readonly activeProfile: PrinterProfileSpec;
  readonly availableProfiles: readonly PrinterProfileSpec[];
  readonly probe: PrinterProbeStatus;
  readonly printJobs: readonly PrintJobRecord[];
  readonly failedJobCount: number;
  readonly fakeFaultMode: PrinterFaultMode;
}

export interface DiagnosticsSupportBundle {
  readonly generatedAtUtc: string;
  readonly includesSalesOrCustomerData: false;
  readonly terminalCode: string;
  readonly runtime: {
    readonly nodeVersion: string;
    readonly platform: string;
    readonly osRelease: string;
    readonly arch: string;
  };
  readonly database: {
    readonly integrityCheck: string;
    readonly journalMode: string;
    readonly synchronousMode: number;
    readonly foreignKeysEnabled: number;
    readonly appliedMigrations: readonly string[];
    readonly pendingOutboxCount: number;
    readonly pendingPrintJobsCount: number;
    readonly failedPrintJobsCount: number;
  };
  readonly hardware: {
    readonly profileId: string;
    readonly transport: string;
    readonly paperWidthMm: number;
    readonly renderMode: string;
    readonly language: string;
    readonly probe: PrinterProbeStatus;
  };
}

export class HardwareDiagnosticsService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly tenantId: string,
    private readonly branchId: string,
    private readonly terminalCode: string,
    private readonly fakePrinter: FakePrinter,
    private readonly printQueue: PrintQueueService,
  ) {}

  public getPrinterConfig(): PrinterConfig {
    const row = this.conn.raw
      .prepare(
        `SELECT value_json
         FROM settings
         WHERE tenant_id = ? AND scope = 'terminal' AND scope_id = ? AND key = ?`,
      )
      .get(this.tenantId, this.terminalCode, PRINTER_CONFIG_SETTING_KEY) as
      { value_json: string } | undefined;

    if (!row) return DEFAULT_PRINTER_CONFIG;
    const parsed = JSON.parse(row.value_json) as Partial<PrinterConfig>;
    return { ...DEFAULT_PRINTER_CONFIG, ...parsed };
  }

  public updatePrinterConfig(patch: Partial<PrinterConfig>): PrinterConfig {
    const merged: PrinterConfig = {
      ...this.getPrinterConfig(),
      ...patch,
    };
    const now = this.clock.nowUtcIso();
    this.conn.raw
      .prepare(
        `INSERT INTO settings (id, tenant_id, scope, scope_id, key, value_json, created_at, updated_at, version)
         VALUES (?, ?, 'terminal', ?, ?, ?, ?, ?, 1)
         ON CONFLICT (tenant_id, scope, scope_id, key)
         DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, version = version + 1`,
      )
      .run(
        generateUuidV7(this.clock),
        this.tenantId,
        this.terminalCode,
        PRINTER_CONFIG_SETTING_KEY,
        JSON.stringify(merged),
        now,
        now,
      );
    return merged;
  }

  public async getDiagnosticsState(): Promise<HardwareDiagnosticsState> {
    const config = this.getPrinterConfig();
    const activeProfile = resolveEffectiveProfile(config);
    const transport = createPrinterTransport(config, this.fakePrinter);
    const probe = await transport.probe();
    const printJobs = this.printQueue.listJobs(30);
    const failedJobCount = printJobs.filter((j) => j.status === "FAILED").length;

    return {
      config,
      activeProfile,
      availableProfiles: Object.values(PRINTER_PROFILES),
      probe,
      printJobs,
      failedJobCount,
      fakeFaultMode: this.fakePrinter.getFaultMode(),
    };
  }

  public setSimulatedFault(mode: PrinterFaultMode): PrinterFaultMode {
    this.fakePrinter.setFaultMode(mode);
    return this.fakePrinter.getFaultMode();
  }

  public testScaleBarcode(
    barcode: string,
    scaleConfig: ScaleBarcodeConfig = DEFAULT_SCALE_BARCODE_CONFIG,
  ): ReturnType<typeof parseScaleBarcode> {
    return parseScaleBarcode(barcode.trim(), scaleConfig);
  }

  public async generateSupportBundle(): Promise<DiagnosticsSupportBundle> {
    const config = this.getPrinterConfig();
    const transport = createPrinterTransport(config, this.fakePrinter);
    const probe = await transport.probe();

    const migrations = this.conn.raw
      .prepare("SELECT version FROM schema_migrations ORDER BY version ASC")
      .all() as { version: string }[];
    const outboxRow = this.conn.raw
      .prepare("SELECT COUNT(*) AS c FROM outbox WHERE tenant_id = ? AND acked_at IS NULL")
      .get(this.tenantId) as { c: number };
    const queuedJobsRow = this.conn.raw
      .prepare(
        `SELECT COUNT(*) AS c FROM print_jobs
         WHERE tenant_id = ? AND branch_id = ? AND terminal_code = ? AND status = 'QUEUED'`,
      )
      .get(this.tenantId, this.branchId, this.terminalCode) as { c: number };
    const failedJobsRow = this.conn.raw
      .prepare(
        `SELECT COUNT(*) AS c FROM print_jobs
         WHERE tenant_id = ? AND branch_id = ? AND terminal_code = ? AND status = 'FAILED'`,
      )
      .get(this.tenantId, this.branchId, this.terminalCode) as { c: number };

    return {
      generatedAtUtc: this.clock.nowUtcIso(),
      includesSalesOrCustomerData: false,
      terminalCode: this.terminalCode,
      runtime: {
        nodeVersion: process.version,
        platform: platform(),
        osRelease: release(),
        arch: arch(),
      },
      database: {
        integrityCheck: this.conn.checkIntegrity(),
        journalMode: this.conn.getPragmaString("journal_mode"),
        synchronousMode: this.conn.getPragmaNumber("synchronous"),
        foreignKeysEnabled: this.conn.getPragmaNumber("foreign_keys"),
        appliedMigrations: migrations.map((m) => m.version),
        pendingOutboxCount: outboxRow.c,
        pendingPrintJobsCount: queuedJobsRow.c,
        failedPrintJobsCount: failedJobsRow.c,
      },
      hardware: {
        profileId: config.profileId,
        transport: config.transport,
        paperWidthMm: config.paperWidthMm,
        renderMode: config.renderMode,
        language: config.language,
        probe,
      },
    };
  }
}
