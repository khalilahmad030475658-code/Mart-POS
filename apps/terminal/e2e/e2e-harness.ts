/**
 * Isolated E2E test harness serving the built offline renderer bundle (dist/renderer)
 * alongside a real node:sqlite CheckoutController loopback bridge.
 * Supports full server restarts against the same SQLite database file (Scenario 5).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { DomainError, type Clock } from "@mart-pos/domain";
import {
  startLocalBridgeServer,
  type RunningBridgeServer,
} from "../src/main/local-bridge-server.js";

const DIST_DIR = resolve(import.meta.dirname, "../dist/renderer");

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

export interface E2eEnvironment {
  readonly dir: string;
  readonly dbPath: string;
  readonly backupDir: string;
  readonly staticUrl: string;
  bridge: RunningBridgeServer;
  appUrl(): string;
  restartBridge(nextClock?: Clock): Promise<void>;
  dispose(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      try {
        resolveBody(chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        rejectBody(err);
      }
    });
    req.on("error", rejectBody);
  });
}

async function startStaticRendererServer(
  getBridge: () => RunningBridgeServer,
  getFinalizeDelayMs: () => number,
): Promise<{ server: Server; url: string }> {
  if (!existsSync(join(DIST_DIR, "index.html"))) {
    throw new Error(
      `Built terminal renderer not found at ${DIST_DIR}. Run "pnpm build:terminal" first.`,
    );
  }

  const server = createServer(async (req, res) => {
    const reqUrl = (req.url ?? "/").split("?")[0] ?? "/";

    // Same-origin /api/rpc endpoint (mirrors Electron single-process IPC with zero CORS overhead)
    if (req.method === "POST" && reqUrl === "/api/rpc") {
      try {
        const body = (await readBody(req)) as { channel?: string; payload?: unknown };
        if (!body.channel || typeof body.channel !== "string") {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({ ok: false, code: "INVALID_REQUEST", message: "Missing IPC channel." }),
          );
          return;
        }
        const delayMs = getFinalizeDelayMs();
        if (body.channel === "checkout:finalizeBill" && delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        const data = await getBridge().controller.handleWireChannel(body.channel, body.payload);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, data }));
      } catch (err) {
        if (err instanceof DomainError) {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, code: err.code, message: err.message }));
          return;
        }
        const message = err instanceof Error ? err.message : "Unexpected local service error.";
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, code: "INTERNAL_ERROR", message }));
      }
      return;
    }

    const relPath = reqUrl === "/" ? "index.html" : reqUrl.replace(/^\/+/, "");
    const absPath = resolve(DIST_DIR, relPath);
    if (!absPath.startsWith(DIST_DIR) || !existsSync(absPath)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const contentType = MIME_TYPES[extname(absPath).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType });
    res.end(readFileSync(absPath));
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => resolveReady());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server, url: `http://127.0.0.1:${port}` };
}

export async function createE2eEnvironment(
  options: {
    readonly clock?: Clock;
    readonly extraCatalogItems?: number;
    readonly finalizeDelayMs?: number;
  } = {},
): Promise<E2eEnvironment> {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-e2e-"));
  const dbPath = join(dir, "shop.sqlite");
  const backupDir = join(dir, "backups");
  const finalizeDelayMs = options.finalizeDelayMs ?? 0;

  let bridge = await startLocalBridgeServer({
    dbPath,
    backupDir,
    ...(options.clock ? { clock: options.clock } : {}),
    ...(options.extraCatalogItems !== undefined
      ? { extraCatalogItems: options.extraCatalogItems }
      : {}),
    ...(options.finalizeDelayMs !== undefined ? { finalizeDelayMs: options.finalizeDelayMs } : {}),
  });
  const { server: staticServer, url: staticUrl } = await startStaticRendererServer(
    () => bridge,
    () => finalizeDelayMs,
  );

  return {
    dir,
    dbPath,
    backupDir,
    staticUrl,
    get bridge() {
      return bridge;
    },
    set bridge(next: RunningBridgeServer) {
      bridge = next;
    },
    appUrl() {
      return `${staticUrl}/`;
    },
    async restartBridge(nextClock?: Clock) {
      await bridge.close();
      bridge = await startLocalBridgeServer({
        dbPath,
        backupDir,
        ...(nextClock ? { clock: nextClock } : options.clock ? { clock: options.clock } : {}),
      });
    },
    async dispose() {
      await bridge.close();
      staticServer.closeAllConnections();
      await new Promise<void>((resolveClose) => staticServer.close(() => resolveClose()));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
