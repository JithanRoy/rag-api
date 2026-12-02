// Ingest every .md / .txt file in a folder (recursively).
// Usage: bun run ingest data/shop
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pool } from "../src/db/pool.js";
import { insertDocument } from "../src/ingest/store.js";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: bun run ingest <folder>");
  process.exit(1);
}

const entries = await readdir(dir, { recursive: true, withFileTypes: true });
const files = entries
  .filter((e) => e.isFile() && /\.(md|txt)$/i.test(e.name))
  .map((e) => path.join(e.parentPath, e.name));

if (files.length === 0) console.log(`No .md or .txt files found in ${dir}`);

let failed = 0;
try {
  for (const file of files) {
    const text = await readFile(file, "utf8");
    // Use the first "# Heading" as the title, otherwise the file name
    const title = text.match(/^#\s+(.+)$/m)?.[1].trim() ?? path.basename(file);
    const source = path.relative(process.cwd(), file);
    try {
      const { documentId, chunkCount } = await insertDocument({ source, title, text });
      console.log(`✓ ${source}  (document ${documentId}, ${chunkCount} chunks)`);
    } catch (err) {
      failed++;
      console.error(`✗ ${source}: ${err.message}`);
    }
  }
} finally {
  await pool.end();
}

if (failed) process.exitCode = 1;
