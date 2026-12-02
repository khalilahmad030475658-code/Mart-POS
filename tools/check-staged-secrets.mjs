/**
 * Pre-commit and CI secret hygiene guard (AGENTS.md Rule 12, ADR-0002).
 *
 * Blocks committing:
 * - `.env` / `.env.*` files (except `.env.example`)
 * - Private keys, keystores, certificates, and credential files
 * - Non-empty values inside `.env.example`
 * - Hardcoded private keys or cloud/API tokens in tracked or staged files
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const BINARY_EXTENSIONS = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".zip",
  ".gz",
  ".tar",
  ".sqlite",
  ".sqlite3",
  ".db",
]);

const SELF_CONTENT_EXEMPT_PATHS = new Set([
  "tools/check-staged-secrets.mjs",
  "tools/check-staged-secrets.d.mts",
  "tools/workspace-guards.test.ts",
]);

const FORBIDDEN_PATH_EXTENSIONS = /\.(pem|key|p12|pfx|jks|keystore|crt|cer|der|enc)$/i;
const FORBIDDEN_CREDENTIAL_BASENAMES =
  /^(fbr-credentials.*|service-account.*\.json|sentry\.properties|\.sentryclirc)$/i;
const FORBIDDEN_DIR_SEGMENTS = /(^|\/)(secrets|credentials)\//i;

const SECRET_CONTENT_PATTERNS = [
  {
    label: "Private key block",
    regex: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  },
  {
    label: "AWS access key ID",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    label: "GitHub personal access token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  },
  {
    label: "Stripe live secret key",
    regex: /\bsk_live_[0-9a-zA-Z]{24,}\b/,
  },
  {
    label: "Slack API token",
    regex: /\bxox[baprs]-[0-9a-zA-Z-]{10,}\b/,
  },
  {
    label: "Google API key",
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/,
  },
];

function normalizePath(filePath) {
  return filePath.replaceAll("\\", "/").replace(/^\.\//, "");
}

/**
 * Inspects a repository-relative file path for forbidden secret, env, or key filenames.
 * @param {string} filePath
 * @returns {string[]}
 */
export function scanFilePathForSecrets(filePath) {
  const normalized = normalizePath(filePath);
  const base = basename(normalized);

  if (
    base === ".env.example" ||
    normalized === "tools/check-staged-secrets.mjs" ||
    normalized === "tools/check-staged-secrets.d.mts"
  ) {
    return [];
  }

  const findings = [];

  if (/^\.env(\..+)?$/i.test(base)) {
    findings.push(`${normalized}: forbidden environment file (only .env.example may be committed)`);
  }

  if (FORBIDDEN_PATH_EXTENSIONS.test(base)) {
    findings.push(`${normalized}: forbidden private key, certificate, or encrypted file`);
  }

  if (FORBIDDEN_CREDENTIAL_BASENAMES.test(base)) {
    findings.push(`${normalized}: forbidden credential configuration file`);
  }

  if (FORBIDDEN_DIR_SEGMENTS.test(normalized)) {
    findings.push(`${normalized}: files inside secrets/ or credentials/ must never be committed`);
  }

  const isDocOrAgentPath = normalized.startsWith("docs/") || normalized.startsWith(".agents/");
  if (
    !isDocOrAgentPath &&
    /(secret|credential)/i.test(base) &&
    !/\.test\.[cm]?[jt]sx?$/i.test(base)
  ) {
    findings.push(`${normalized}: filename indicates secret or credential material`);
  }

  return findings;
}

/**
 * Inspects text file content for private keys, API tokens, or non-empty .env.example entries.
 * @param {string} filePath
 * @param {string} content
 * @returns {string[]}
 */
export function scanContentForSecrets(filePath, content) {
  const normalized = normalizePath(filePath);
  const base = basename(normalized);
  const findings = [];

  if (base === ".env.example") {
    const lines = content.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx += 1) {
      const trimmed = (lines[idx] ?? "").trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (!/^[A-Z0-9_]+=$/.test(trimmed)) {
        findings.push(
          `${normalized}:${idx + 1}: .env.example must contain variable NAMES ONLY with empty values`,
        );
      }
    }
    return findings;
  }

  for (const pattern of SECRET_CONTENT_PATTERNS) {
    if (pattern.regex.test(content)) {
      findings.push(`${normalized}: detected ${pattern.label}`);
    }
  }

  return findings;
}

function listTargetFiles(scanAll) {
  const args = scanAll
    ? ["ls-files", "-z"]
    : ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"];
  const raw = execFileSync("git", args, { encoding: "utf8" });
  return raw.split("\0").filter((entry) => entry.length > 0);
}

function runCli() {
  const scanAll = process.argv.includes("--all");
  const files = listTargetFiles(scanAll);
  const allFindings = [];

  for (const relPath of files) {
    const normalized = normalizePath(relPath);
    allFindings.push(...scanFilePathForSecrets(normalized));

    if (SELF_CONTENT_EXEMPT_PATHS.has(normalized)) {
      continue;
    }
    if (BINARY_EXTENSIONS.has(extname(normalized).toLowerCase())) {
      continue;
    }

    const absPath = resolve(process.cwd(), normalized);
    if (!existsSync(absPath)) {
      continue;
    }

    const content = readFileSync(absPath, "utf8");
    allFindings.push(...scanContentForSecrets(normalized, content));
  }

  if (allFindings.length > 0) {
    console.error("Secret check failed. Remove or untrack the following items before continuing:");
    for (const finding of allFindings) {
      console.error(`  - ${finding}`);
    }
    process.exit(1);
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectExecution) {
  runCli();
}
