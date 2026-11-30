/**
 * Loopback-only (127.0.0.1) HTTP-RPC adapter over CheckoutController.
 * Serves the exact same Zod-validated IPC channels used by Electron preload so Vite dev
 * and Playwright E2E/performance tests execute against real node:sqlite Phase 1A services.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { openLocalDatabase, runMigrations, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, SystemClock, type Clock } from "@mart-pos/domain";
import { CheckoutController } from "./services/checkout-controller.js";

export interface LocalBridgeOptions {
  readonly dbPath: string;
  readonly backupDir?: string;
  readonly host?: string;
  readonly port?: number;
  readonly clock?: Clock;
  readonly extraCatalogItems?: number;
  readonly finalizeDelayMs?: number;
}

export interface RunningBridgeServer {
  readonly url: string;
  readonly port: number;
  readonly controller: CheckoutController;
  readonly conn: LocalDatabaseConnection;
  setFinalizeDelayMs(ms: number): void;
  close(): Promise<void>;
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  });
  res.end(payload);
}

export async function startLocalBridgeServer(
  options: LocalBridgeOptions,
): Promise<RunningBridgeServer> {
  const clock = options.clock ?? new SystemClock();
  const conn = openLocalDatabase(options.dbPath);
  runMigrations(conn, options.backupDir ? { clock, backupDir: options.backupDir } : { clock });
  const controller = CheckoutController.bootstrapDemoShop(
    conn,
    clock,
    options.extraCatalogItems !== undefined ? { extraCatalogItems: options.extraCatalogItems } : {},
  );

  let finalizeDelayMs = options.finalizeDelayMs ?? 0;

  const server: Server = createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
        "Access-Control-Max-Age": "86400",
      });
      res.end();
      return;
    }

    const urlPath = req.url ?? "/";
    if (req.method === "GET" && urlPath === "/health") {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && urlPath === "/api/rpc") {
      try {
        const body = (await readJsonBody(req)) as { channel?: string; payload?: unknown };
        if (!body.channel || typeof body.channel !== "string") {
          sendJson(res, 400, { code: "INVALID_REQUEST", message: "Missing IPC channel." });
          return;
        }
        if (body.channel === "checkout:finalizeBill" && finalizeDelayMs > 0) {
          await new Promise((r) => setTimeout(r, finalizeDelayMs));
        }
        const data = await controller.handleWireChannel(body.channel, body.payload);
        sendJson(res, 200, { ok: true, data });
      } catch (err) {
        if (err instanceof DomainError) {
          sendJson(res, 400, { ok: false, code: err.code, message: err.message });
          return;
        }
        const message = err instanceof Error ? err.message : "Unexpected local service error.";
        sendJson(res, 500, { ok: false, code: "INTERNAL_ERROR", message });
      }
      return;
    }

    sendJson(res, 404, { ok: false, code: "NOT_FOUND", message: "Route not found." });
  });

  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 0;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;

  return {
    url: `http://${host}:${actualPort}`,
    port: actualPort,
    controller,
    conn,
    setFinalizeDelayMs(ms: number) {
      finalizeDelayMs = ms;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      conn.close();
    },
  };
}
