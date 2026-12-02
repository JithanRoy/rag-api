// Step 1: runMigration(pool, filePath)
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./pool.js";

export async function runMigration(pool, filePath) {
  const sql = await readFile(filePath, "utf8");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);
    await client.query("COMMIT");
    console.log(`Migration ${filePath} applied successfully.`);
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(
      `Error occurred while applying migration ${filePath}:`,
      error,
    );
    throw error;
  } finally {
    client.release();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = path.resolve(
    import.meta.dirname,
    "../../migrations/001_init.sql",
  );

  try {
    await runMigration(pool, file);
  } catch (error) {
    console.error("Error occurred while running migration:", error);
  } finally {
    await pool.end(); // Close the pool connection so the process can exit gracefully
  }
}
