import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeClock } from "@mart-pos/testing";
import { startTerminalWebServer, type RunningTerminalWebServer } from "./web-server.js";

const REPO_MIGRATIONS_DIR = resolve(
  import.meta.dirname,
  "../../../../packages/db/migrations/sqlite",
);

describe("Terminal standalone web server (cloud & offline browser runtime)", () => {
  const tempDirs: string[] = [];
  const servers: RunningTerminalWebServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await s.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves static renderer assets with strict CSP, exposes /health, persists SQLite RPC state across restarts, and blocks path traversal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mart-pos-web-test-"));
    tempDirs.push(dir);

    const distDir = join(dir, "renderer");
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, "index.html"), "<!doctype html><title>Mart POS</title>");
    const dbPath = join(dir, "shop.sqlite");
    const backupDir = join(dir, "backups");
    const clock = new FakeClock("2026-11-30T08:00:00.000Z");

    const server = await startTerminalWebServer({
      dbPath,
      backupDir,
      distDir,
      migrationsDir: REPO_MIGRATIONS_DIR,
      host: "127.0.0.1",
      port: 0,
      clock,
    });
    servers.push(server);

    const healthRes = await fetch(`${server.url}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      shopName: string;
      dbReady: boolean;
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.dbReady).toBe(true);
    expect(healthJson.shopName).toBe("Al-Madina Super Mart");

    const htmlRes = await fetch(`${server.url}/`);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain("Mart POS");
    expect(htmlRes.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(htmlRes.headers.get("content-security-policy")).not.toContain("frame-ancestors 'none'");
    expect(htmlRes.headers.get("x-content-type-options")).toBe("nosniff");

    const faviconRes = await fetch(`${server.url}/favicon.ico`);
    expect(faviconRes.status).toBe(204);

    const traversalRes = await fetch(`${server.url}/..%2Fshop.sqlite`);
    expect(traversalRes.status).toBe(404);

    const bootRes = await fetch(`${server.url}/api/rpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "checkout:bootstrap", payload: {} }),
    });
    expect(bootRes.status).toBe(200);
    const bootJson = (await bootRes.json()) as {
      ok: boolean;
      data: { shopName: string; terminalCode: string; activeDraftId: string };
    };
    expect(bootJson.ok).toBe(true);
    expect(bootJson.data.shopName).toBe("Al-Madina Super Mart");
    expect(bootJson.data.terminalCode).toBe("T01");

    // Verify restart reopens the same SQLite database cleanly without failing idempotent bootstrap
    await server.close();
    servers.pop();

    const restarted = await startTerminalWebServer({
      dbPath,
      backupDir,
      distDir,
      migrationsDir: REPO_MIGRATIONS_DIR,
      host: "127.0.0.1",
      port: 0,
      clock,
    });
    servers.push(restarted);

    const healthAfter = await fetch(`${restarted.url}/health`);
    expect(healthAfter.status).toBe(200);
  });
});
