// Step 4: insertDocument({ source, title, text }) -> { documentId, chunkCount }
import { pool } from "../db/pool.js";
import { chunkText } from "./chunk.js";
import { embed } from "./embed.js";

export async function insertDocument({ source, title = null, text }) {
  // 1. Do the slow work BEFORE touching the database
  const chunks = chunkText(text);
  if (chunks.length === 0) throw new Error(`No content to ingest for ${source}`);

  const embeddings = await embed(chunks.map((c) => `search_document: ${c}`));

  // 2. Write everything in one transaction
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Upsert the document: re-ingesting the same source updates it instead of failing.
    // The full text is kept in `content` so the admin page can show and edit it.
    const { rows } = await client.query(
      `INSERT INTO documents (source, title, content)
       VALUES ($1, $2, $3)
       ON CONFLICT (source) DO UPDATE
         SET title = EXCLUDED.title, content = EXCLUDED.content, updated_at = now()
       RETURNING id`,
      [source, title, text],
    );
    const documentId = rows[0].id;

    // Replace any chunks from a previous ingest
    await client.query("DELETE FROM chunks WHERE document_id = $1", [documentId]);

    // Insert all chunks in one query using parallel arrays
    await client.query(
      `INSERT INTO chunks (document_id, chunk_index, content, embedding)
       SELECT $1, idx, content, emb
       FROM unnest($2::int[], $3::text[], $4::vector[]) AS t(idx, content, emb)`,
      [
        documentId,
        chunks.map((_, i) => i),
        chunks,
        embeddings.map((v) => JSON.stringify(v)), // pgvector accepts '[0.1,0.2,...]'
      ],
    );

    await client.query("COMMIT");
    return { documentId, chunkCount: chunks.length };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
