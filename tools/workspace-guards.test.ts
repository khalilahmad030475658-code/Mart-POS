import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scanContentForSecrets, scanFilePathForSecrets } from "./check-staged-secrets.mjs";

const ROOT = resolve(import.meta.dirname, "..");

const WORKSPACES = [
  "apps/terminal",
  "apps/control-panel",
  "apps/owner-console",
  "services/api",
  "services/worker",
  "packages/domain",
  "packages/schemas",
  "packages/db",
  "packages/fiscal",
  "packages/ui",
  "packages/i18n",
  "packages/testing",
] as const;

describe("Phase 0A repository bootstrap guards (Blueprint 4.3, 4.4, AGENTS.md)", () => {
  it("runs tests in deterministic Asia/Karachi timezone", () => {
    expect(process.env["TZ"]).toBe("Asia/Karachi");
  });

  it("contains every directory and package skeleton defined in Blueprint 4.3", () => {
    for (const dir of WORKSPACES) {
      expect(existsSync(resolve(ROOT, dir, "package.json")), `${dir}/package.json missing`).toBe(
        true,
      );
      expect(existsSync(resolve(ROOT, dir, "tsconfig.json")), `${dir}/tsconfig.json missing`).toBe(
        true,
      );
      expect(existsSync(resolve(ROOT, dir, "src/index.ts")), `${dir}/src/index.ts missing`).toBe(
        true,
      );
    }

    for (const docDir of ["docs/fbr", "docs/adr", "docs/runbooks", "tools"]) {
      expect(existsSync(resolve(ROOT, docDir)), `${docDir} missing`).toBe(true);
    }
  });

  it("keeps packages/domain completely free of runtime dependencies (Blueprint 4.4)", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "packages/domain/package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };

    expect(Object.keys(pkg.dependencies ?? {})).toHaveLength(0);
  });

  it("pins exact dependency versions in root package.json (AGENTS.md Method)", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [name, version] of Object.entries(allDeps)) {
      expect(version, `${name} must use exact pinned version`).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it("keeps .env.example strictly variable NAMES ONLY with empty values", () => {
    const lines = readFileSync(resolve(ROOT, ".env.example"), "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      expect(trimmed, `Non-empty or malformed .env.example entry: ${trimmed}`).toMatch(
        /^[A-Z0-9_]+=$/,
      );
    }
  });

  it("protects secrets, keys, and local databases in .gitignore", () => {
    const gitignore = readFileSync(resolve(ROOT, ".gitignore"), "utf8");
    for (const required of [".env", ".env.*", "!.env.example", "*.pem", "*.key", "*.sqlite"]) {
      expect(gitignore).toContain(required);
    }
  });

  it("configures pre-commit hook and CI workflow with lint, typecheck, test, and secret scanning", () => {
    const preCommit = readFileSync(resolve(ROOT, ".husky/pre-commit"), "utf8");
    expect(preCommit).toContain("lint-staged");
    expect(preCommit).toContain("check-staged-secrets.mjs");

    const ci = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain("pnpm lint");
    expect(ci).toContain("pnpm typecheck");
    expect(ci).toContain("pnpm test");
    expect(ci).toContain("gitleaks");
  });

  it("detects forbidden secret files and private-key payloads in staged secret scanner", () => {
    expect(scanFilePathForSecrets(".env.local").length).toBeGreaterThan(0);
    expect(scanFilePathForSecrets("certs/signing.pfx").length).toBeGreaterThan(0);
    expect(scanFilePathForSecrets(".env.example")).toHaveLength(0);

    expect(
      scanContentForSecrets("app.ts", "-----BEGIN PRIVATE KEY-----\nMIIEvAIBADANBg==").length,
    ).toBeGreaterThan(0);
    expect(
      scanContentForSecrets(".env.example", "JWT_SIGNING_SECRET=leaked-value\n").length,
    ).toBeGreaterThan(0);
    expect(scanContentForSecrets(".env.example", "JWT_SIGNING_SECRET=\n")).toHaveLength(0);
  });
});
