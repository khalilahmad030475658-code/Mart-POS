/**
 * Standalone HTTP server for running the built Mart POS Terminal renderer alongside
 * the real local node:sqlite CheckoutController over same-origin /api/rpc.
 *
 * Designed for independent remote/cloud previews and browser-based operation:
 * - Zero external dependencies; uses Node 24 built-ins + existing Phase 1A-2 services.
 * - Strict offline Content-Security-Policy (AGENTS.md Rule 7 & Rule 13).
 * - Persists SQLite state across restarts via POS_DB_PATH / POS_BACKUP_DIR.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, isAbsolute, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { openLocalDatabase, runMigrations, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, SystemClock, type Clock } from "@mart-pos/domain";
import { CheckoutController } from "./services/checkout-controller.js";

const WEB_STRICT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

const MAX_RPC_BODY_BYTES = 10 * 1024 * 1024;

export interface TerminalWebServerOptions {
  readonly dbPath?: string;
  readonly backupDir?: string;
  readonly distDir?: string;
  readonly migrationsDir?: string;
  readonly host?: string;
  readonly port?: number;
  readonly clock?: Clock;
}

export interface RunningTerminalWebServer {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly dbPath: string;
  readonly backupDir: string;
  readonly controller: CheckoutController;
  readonly conn: LocalDatabaseConnection;
  close(): Promise<void>;
}

function getRepoRoot(): string {
  return resolve(import.meta.dirname, "../../../..");
}

function loadOptionalDotEnv(): void {
  if (typeof process.loadEnvFile !== "function") return;
  const candidates = [resolve(process.cwd(), ".env"), resolve(getRepoRoot(), ".env")];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
  }
}

function resolvePathFromRepo(rawPath: string | undefined, fallbackRelative: string): string {
  const chosen = rawPath?.trim() ? rawPath.trim() : fallbackRelative;
  return isAbsolute(chosen) ? chosen : resolve(getRepoRoot(), chosen);
}

function resolveMigrationsDir(explicit?: string): string {
  if (explicit) return explicit;
  const candidates = [
    resolve(getRepoRoot(), "packages/db/migrations/sqlite"),
    resolve(process.cwd(), "packages/db/migrations/sqlite"),
    resolve(process.cwd(), "../../packages/db/migrations/sqlite"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0] ?? resolve(process.cwd(), "packages/db/migrations/sqlite");
}

function resolveDistDir(explicit?: string): string {
  if (explicit) return explicit;
  const candidates = [
    resolve(import.meta.dirname, "../renderer"),
    resolve(import.meta.dirname, "../../dist/renderer"),
    resolve(getRepoRoot(), "apps/terminal/dist/renderer"),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "index.html"))) return candidate;
  }
  return candidates[0] ?? resolve(getRepoRoot(), "apps/terminal/dist/renderer");
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_RPC_BODY_BYTES) {
        rejectBody(new DomainError("PAYLOAD_TOO_LARGE", "Request body exceeds maximum size."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolveBody({});
        return;
      }
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        rejectBody(err);
      }
    });
    req.on("error", rejectBody);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(JSON.stringify(body));
}

export async function startTerminalWebServer(
  options: TerminalWebServerOptions = {},
): Promise<RunningTerminalWebServer> {
  const clock = options.clock ?? new SystemClock();
  const dbPath = resolvePathFromRepo(
    options.dbPath ?? process.env["POS_DB_PATH"],
    "data/mart-pos.sqlite",
  );
  const backupDir = resolvePathFromRepo(
    options.backupDir ?? process.env["POS_BACKUP_DIR"],
    "data/backups",
  );
  const distDir = resolveDistDir(options.distDir);
  const migrationsDir = resolveMigrationsDir(options.migrationsDir);

  if (!existsSync(join(distDir, "index.html"))) {
    throw new Error(
      `Built terminal renderer not found at ${distDir}. Run "pnpm build:terminal" first.`,
    );
  }

  const conn = openLocalDatabase(dbPath);
  runMigrations(conn, { clock, backupDir, migrationsDir });
  const controller = CheckoutController.bootstrapDemoShop(conn, clock);

  const resolvedDistRoot = resolve(distDir);
  const distRootWithSep = resolvedDistRoot.endsWith(sep)
    ? resolvedDistRoot
    : `${resolvedDistRoot}${sep}`;

  const server: Server = createServer(async (req, res) => {
    try {
      const rawUrl = (req.url ?? "/").split("?")[0] ?? "/";

      if (req.method === "GET" && rawUrl === "/health") {
        const boot = controller.getBootstrapState();
        sendJson(res, 200, {
          ok: true,
          dbReady: true,
          shopName: boot.shopName,
          terminalCode: boot.terminalCode,
        });
        return;
      }

      if (
        (req.method === "GET" || req.method === "HEAD") &&
        rawUrl === "/favicon.ico" &&
        !existsSync(join(resolvedDistRoot, "favicon.ico"))
      ) {
        res.writeHead(204, { "Cache-Control": "public, max-age=86400" });
        res.end();
        return;
      }

      if (req.method === "POST" && rawUrl === "/api/rpc") {
        try {
          const body = (await readJsonBody(req)) as { channel?: string; payload?: unknown };
          if (!body.channel || typeof body.channel !== "string") {
            sendJson(res, 400, {
              ok: false,
              code: "INVALID_REQUEST",
              message: "Missing IPC channel.",
            });
            return;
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

      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(res, 405, {
          ok: false,
          code: "METHOD_NOT_ALLOWED",
          message: "Method not allowed.",
        });
        return;
      }

      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(rawUrl);
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Bad request");
        return;
      }

      const relPath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
      const absPath = resolve(resolvedDistRoot, relPath);

      if (absPath !== resolvedDistRoot && !absPath.startsWith(distRootWithSep)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }

      let fileToServe: string | null = null;
      if (existsSync(absPath) && statSync(absPath).isFile()) {
        fileToServe = absPath;
      } else if (extname(relPath) === "") {
        fileToServe = join(resolvedDistRoot, "index.html");
      }

      if (!fileToServe || !existsSync(fileToServe)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }

      const ext = extname(fileToServe).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
      const cacheControl = ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable";
      const payload = readFileSync(fileToServe);

      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Security-Policy": WEB_STRICT_CSP,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": cacheControl,
      });
      res.end(req.method === "HEAD" ? undefined : payload);
    } catch (err) {
      if (!res.headersSent) {
        const message = err instanceof Error ? err.message : "Unexpected server error.";
        sendJson(res, 500, { ok: false, code: "INTERNAL_ERROR", message });
      } else {
        res.end();
      }
    }
  });

  const configuredHost = options.host ?? process.env["POS_WEB_HOST"]?.trim();
  const parsedPort = Number.parseInt(
    process.env["POS_WEB_PORT"] ?? process.env["PORT"] ?? "4173",
    10,
  );
  const requestedPort =
    options.port !== undefined ? options.port : Number.isNaN(parsedPort) ? 4173 : parsedPort;

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    if (configuredHost) {
      server.listen(requestedPort, configuredHost, () => resolveReady());
    } else {
      server.listen(requestedPort, () => resolveReady());
    }
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  const displayHost =
    !configuredHost || configuredHost === "0.0.0.0" || configuredHost === "::"
      ? "127.0.0.1"
      : configuredHost;

  return {
    url: `http://${displayHost}:${actualPort}`,
    host: configuredHost ?? "::",
    port: actualPort,
    dbPath,
    backupDir,
    controller,
    conn,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      conn.close();
    },
  };
}

async function runCli(): Promise<void> {
  process.env["TZ"] = process.env["TZ"] || "Asia/Karachi";
  loadOptionalDotEnv();
  const running = await startTerminalWebServer();
  console.log(`Mart POS Terminal web server listening at ${running.url}`);
  console.log(`SQLite database: ${running.dbPath}`);

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void running.close().finally(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectExecution) {
  void runCli();
}
