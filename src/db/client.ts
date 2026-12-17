import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));

let db: DatabaseSync | undefined;

/**
 * Returns the process-wide SQLite connection, opening it and running
 * migrations on first call. ev-claw is a single Node process with one writer,
 * so a lazily-initialized singleton is sufficient — no connection pool needed.
 */
export function getDb(): DatabaseSync {
  if (db) return db;

  const dbPath = resolve(config.dbPath);
  mkdirSync(dirname(dbPath), { recursive: true });

  db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  runMigrations(db);

  return db;
}

function runMigrations(database: DatabaseSync): void {
  // Migration files live next to this module in both dev (tsx runs src/ directly)
  // and prod (the build script copies *.sql into dist/db/migrations alongside
  // the compiled JS, since tsc doesn't copy non-TS assets on its own).
  const migrationsDir = resolve(moduleDir, "migrations");
  if (!existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  // Each NNNN_*.sql file runs once, in order, and is recorded in
  // schema_migrations. 0001 predates this table, but it's fully idempotent
  // (IF NOT EXISTS), so re-running it on an existing DB the first time is a no-op.
  database.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`
  );
  const applied = new Set(
    (database.prepare(`SELECT name FROM schema_migrations`).all() as Array<{ name: string }>).map((r) => r.name)
  );

  const files = readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(resolve(migrationsDir, file), "utf-8");
    // foreign_keys can only be toggled outside a transaction (SQLite is a
    // no-op otherwise) — some migrations rebuild a table that's the target
    // of another table's FK (SQLite can't ALTER a CHECK constraint
    // directly), which fails with existing rows unless enforcement is
    // off for that rebuild. Safe to do around every migration, not just
    // ones that need it.
    database.exec("PRAGMA foreign_keys = OFF;");
    database.exec("BEGIN");
    try {
      database.exec(sql);
      database.prepare(`INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`).run(file, Date.now());
      database.exec("COMMIT");
    } catch (err) {
      database.exec("ROLLBACK");
      database.exec("PRAGMA foreign_keys = ON;");
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
    database.exec("PRAGMA foreign_keys = ON;");
  }
}

/** For tests: reset the singleton so a fresh getDb() call re-opens/re-migrates. */
export function resetDbForTests(): void {
  db?.close();
  db = undefined;
}
