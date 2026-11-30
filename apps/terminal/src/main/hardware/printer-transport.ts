/**
 * Printer transport abstraction (Blueprint M13 & Owner Phase 1C Profile):
 * - UsbPrinterTransport: writes raw ESC/POS bytes to configured Windows USB printer share/device.
 * - SerialPrinterTransport: writes raw ESC/POS bytes to configured COM serial device path.
 * - LanPrinterTransport: streams raw ESC/POS bytes over TCP port 9100 with strict timeout.
 * - FakePrinter: in-memory test double recording every write and simulating unplugged/paper-out/offline faults.
 */
import { accessSync, constants, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { inspectEscPosBuffer } from "./escpos.js";
import type { PrinterConfig, PrinterTransportKind } from "./printer-profiles.js";

export type PrinterFaultMode = "ok" | "unplugged" | "paper_out" | "offline" | "timeout";

export class PrinterTransportError extends Error {
  public readonly code:
    | "PRINTER_UNPLUGGED"
    | "PRINTER_PAPER_OUT"
    | "PRINTER_OFFLINE"
    | "PRINTER_TIMEOUT"
    | "PRINTER_IO_ERROR";

  public constructor(code: PrinterTransportError["code"], message: string) {
    super(message);
    this.name = "PrinterTransportError";
    this.code = code;
  }
}

export interface PrinterProbeStatus {
  readonly transport: PrinterTransportKind;
  readonly target: string;
  readonly online: boolean;
  readonly faultMode: PrinterFaultMode;
  readonly message: string;
}

export interface PrinterTransport {
  readonly kind: PrinterTransportKind;
  readonly target: string;
  probe(): Promise<PrinterProbeStatus>;
  write(
    bytes: Uint8Array,
    meta?: { readonly jobId?: string; readonly docNumber?: string },
  ): Promise<void>;
}

export interface RecordedPrintWrite {
  readonly jobId: string | null;
  readonly docNumber: string | null;
  readonly bytes: Uint8Array;
  readonly inspection: ReturnType<typeof inspectEscPosBuffer>;
}

/**
 * Deterministic in-memory fake printer for tests & simulated hardware mode (Blueprint M13 & Scenario 6).
 */
export class FakePrinter implements PrinterTransport {
  public readonly kind: PrinterTransportKind = "fake";
  public readonly target = "FakePrinter (Simulated 80mm ESC/POS)";
  private faultMode: PrinterFaultMode = "ok";
  private readonly writes: RecordedPrintWrite[] = [];

  public setFaultMode(mode: PrinterFaultMode): void {
    this.faultMode = mode;
  }

  public getFaultMode(): PrinterFaultMode {
    return this.faultMode;
  }

  public getRecordedWrites(): readonly RecordedPrintWrite[] {
    return this.writes;
  }

  public clearRecordedWrites(): void {
    this.writes.length = 0;
  }

  public async probe(): Promise<PrinterProbeStatus> {
    if (this.faultMode === "ok") {
      return {
        transport: "fake",
        target: this.target,
        online: true,
        faultMode: "ok",
        message: "Printer is ready.",
      };
    }
    return {
      transport: "fake",
      target: this.target,
      online: false,
      faultMode: this.faultMode,
      message: faultMessage(this.faultMode),
    };
  }

  public async write(
    bytes: Uint8Array,
    meta?: { readonly jobId?: string; readonly docNumber?: string },
  ): Promise<void> {
    if (this.faultMode !== "ok") {
      throw faultToError(this.faultMode);
    }
    const copy = new Uint8Array(bytes);
    this.writes.push({
      jobId: meta?.jobId ?? null,
      docNumber: meta?.docNumber ?? null,
      bytes: copy,
      inspection: inspectEscPosBuffer(copy),
    });
  }
}

function faultMessage(mode: PrinterFaultMode): string {
  switch (mode) {
    case "unplugged":
      return "Printer cable is unplugged. Check the USB or LAN connection, then retry.";
    case "paper_out":
      return "Receipt printer is out of paper. Load a fresh thermal roll, then retry.";
    case "offline":
      return "Receipt printer is offline or powered off. Switch it on, then retry.";
    case "timeout":
      return "Printer did not respond in time. Check power and network, then retry.";
    default:
      return "Printer is ready.";
  }
}

function faultToError(mode: PrinterFaultMode): PrinterTransportError {
  switch (mode) {
    case "unplugged":
      return new PrinterTransportError("PRINTER_UNPLUGGED", faultMessage("unplugged"));
    case "paper_out":
      return new PrinterTransportError("PRINTER_PAPER_OUT", faultMessage("paper_out"));
    case "timeout":
      return new PrinterTransportError("PRINTER_TIMEOUT", faultMessage("timeout"));
    default:
      return new PrinterTransportError("PRINTER_OFFLINE", faultMessage("offline"));
  }
}

export class UsbPrinterTransport implements PrinterTransport {
  public readonly kind: PrinterTransportKind = "usb";
  public readonly target: string;

  public constructor(devicePath: string) {
    this.target = devicePath.trim();
  }

  public async probe(): Promise<PrinterProbeStatus> {
    if (!this.target) {
      return {
        transport: "usb",
        target: "(unconfigured)",
        online: false,
        faultMode: "unplugged",
        message: "No USB printer device path configured.",
      };
    }
    try {
      accessSync(this.target, constants.W_OK);
      return {
        transport: "usb",
        target: this.target,
        online: true,
        faultMode: "ok",
        message: "USB printer path is writable.",
      };
    } catch {
      return {
        transport: "usb",
        target: this.target,
        online: false,
        faultMode: "unplugged",
        message: `USB printer path ${this.target} was not reachable. Verify USB cable and Windows printer share.`,
      };
    }
  }

  public async write(bytes: Uint8Array): Promise<void> {
    if (!this.target) {
      throw new PrinterTransportError(
        "PRINTER_UNPLUGGED",
        "No USB printer device path configured. Open Hardware Diagnostics to configure it.",
      );
    }
    try {
      writeFileSync(this.target, bytes);
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Write error";
      throw new PrinterTransportError(
        "PRINTER_UNPLUGGED",
        `Could not write to USB printer (${this.target}): ${detail}. Check the cable, then retry.`,
      );
    }
  }
}

export class SerialPrinterTransport implements PrinterTransport {
  public readonly kind: PrinterTransportKind = "serial";
  public readonly target: string;

  public constructor(
    portPath: string,
    public readonly baudRate = 9600,
  ) {
    this.target = `${portPath.trim()} @ ${baudRate} baud`;
    this.rawPath = portPath.trim();
  }

  private readonly rawPath: string;

  public async probe(): Promise<PrinterProbeStatus> {
    if (!this.rawPath) {
      return {
        transport: "serial",
        target: "(unconfigured)",
        online: false,
        faultMode: "unplugged",
        message: "No serial COM port configured.",
      };
    }
    try {
      accessSync(this.rawPath, constants.W_OK);
      return {
        transport: "serial",
        target: this.target,
        online: true,
        faultMode: "ok",
        message: "Serial port is accessible.",
      };
    } catch {
      return {
        transport: "serial",
        target: this.target,
        online: false,
        faultMode: "unplugged",
        message: `Serial port ${this.rawPath} is not reachable. Check the COM cable and port number.`,
      };
    }
  }

  public async write(bytes: Uint8Array): Promise<void> {
    if (!this.rawPath) {
      throw new PrinterTransportError("PRINTER_UNPLUGGED", "No serial COM port configured.");
    }
    try {
      writeFileSync(this.rawPath, bytes);
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Serial write error";
      throw new PrinterTransportError(
        "PRINTER_OFFLINE",
        `Could not write to serial printer (${this.rawPath}): ${detail}.`,
      );
    }
  }
}

export class LanPrinterTransport implements PrinterTransport {
  public readonly kind: PrinterTransportKind = "lan";
  public readonly target: string;

  public constructor(
    private readonly host: string,
    private readonly port = 9100,
    private readonly timeoutMs = 3000,
  ) {
    this.target = `${host}:${port}`;
  }

  public async probe(): Promise<PrinterProbeStatus> {
    return new Promise((resolve) => {
      const socket = new Socket();
      let settled = false;
      const done = (status: PrinterProbeStatus): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(status);
      };
      socket.setTimeout(this.timeoutMs);
      socket.once("connect", () => {
        done({
          transport: "lan",
          target: this.target,
          online: true,
          faultMode: "ok",
          message: `LAN printer reachable at ${this.target}.`,
        });
      });
      socket.once("timeout", () => {
        done({
          transport: "lan",
          target: this.target,
          online: false,
          faultMode: "timeout",
          message: `LAN printer timed out at ${this.target}. Check network cable and IP address.`,
        });
      });
      socket.once("error", () => {
        done({
          transport: "lan",
          target: this.target,
          online: false,
          faultMode: "offline",
          message: `LAN printer at ${this.target} refused or failed connection.`,
        });
      });
      socket.connect(this.port, this.host);
    });
  }

  public async write(bytes: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = new Socket();
      let settled = false;
      const fail = (err: PrinterTransportError): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        reject(err);
      };
      socket.setTimeout(this.timeoutMs);
      socket.once("timeout", () => {
        fail(
          new PrinterTransportError(
            "PRINTER_TIMEOUT",
            `LAN printer timed out at ${this.target}. Check network connection and retry.`,
          ),
        );
      });
      socket.once("error", (err) => {
        fail(
          new PrinterTransportError(
            "PRINTER_OFFLINE",
            `LAN printer connection failed (${this.target}): ${err.message}.`,
          ),
        );
      });
      socket.connect(this.port, this.host, () => {
        socket.write(bytes, (writeErr) => {
          if (writeErr) {
            fail(
              new PrinterTransportError(
                "PRINTER_IO_ERROR",
                `LAN printer write failed (${this.target}): ${writeErr.message}.`,
              ),
            );
            return;
          }
          socket.end(() => {
            if (!settled) {
              settled = true;
              resolve();
            }
          });
        });
      });
    });
  }
}

export function createPrinterTransport(
  config: PrinterConfig,
  fakePrinter: FakePrinter,
): PrinterTransport {
  switch (config.transport) {
    case "usb":
      return new UsbPrinterTransport(config.usbDevicePath);
    case "serial":
      return new SerialPrinterTransport(config.serialPortPath, config.serialBaudRate);
    case "lan":
      return new LanPrinterTransport(config.lanHost, config.lanPort, config.lanTimeoutMs);
    case "fake":
    default:
      return fakePrinter;
  }
}
