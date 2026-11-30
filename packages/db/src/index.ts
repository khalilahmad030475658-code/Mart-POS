/**
 * @mart-pos/db — Local SQLite engine, forward-only migrations, UUIDv7, and hash chain.
 */
export { openLocalDatabase, toBigIntValue, type LocalDatabaseConnection } from "./connection.js";
export {
  canonicalJson,
  computeDocumentHash,
  GENESIS_HASH,
  verifyHashChain,
  type HashChainEntry,
  type HashChainVerification,
} from "./hash-chain.js";
export {
  runMigrations,
  type MigrationDefinition,
  type RunMigrationsOptions,
  type RunMigrationsResult,
} from "./migrator.js";
export { generateUuidV7 } from "./uuidv7.js";
