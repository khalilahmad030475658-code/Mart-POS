/**
 * CLI wrapper for seeding a realistic Pakistani mart local SQLite DB (10,000 items, 2,000 bills).
 * Usage: pnpm exec tsx tools/seed-mart.ts [outputPath]  (or via apps/terminal seed service)
 */
import { resolve } from "node:path";
import { SystemClock } from "../packages/domain/src/index.js";
import { seedPakistaniMart } from "../apps/terminal/src/main/services/seed-mart.js";

const targetPath = resolve(process.argv[2] ?? "data/seeded-mart.sqlite");
const summary = seedPakistaniMart({
  dbPath: targetPath,
  backupDir: resolve("data/backups"),
  itemCount: 10_000,
  billCount: 2_000,
  clock: new SystemClock(),
});

console.log(
  `Seeded ${summary.itemsCreated} items and ${summary.billsCreated} finalized bills into ${targetPath}.`,
);
