// Step 1: runMigration(pool, filePath) + run every pending migrations/*.sql in order
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./pool.js";

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../../migrations");

// Apply one migration file in a transaction and record it in schema_migrations
export async function runMigration(pool, filePath) {
  const sql = await readFile(filePath, "utf8");
  const name = path.basename(filePath);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);
    await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
    await client.query("COMMIT");
    console.log(`✓ ${name} applied`);
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(`✗ ${name} failed:`, error.message);
    throw error;
  } finally {
    client.release();
  }
}

// Run every .sql file in migrations/ that hasn't been applied yet, in file-name order
export async function runPendingMigrations(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  const { rows } = await pool.query("SELECT name FROM schema_migrations");
  const applied = new Set(rows.map((r) => r.name));

  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  const pending = files.filter((f) => !applied.has(f));

  if (pending.length === 0) console.log("Database is up to date.");
  for (const file of pending) {
    await runMigration(pool, path.join(MIGRATIONS_DIR, file));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await runPendingMigrations(pool);
  } catch {
    process.exitCode = 1;
  } finally {
    await pool.end(); // Close the pool connection so the process can exit gracefully
  }
}
