// Step 5: searchChunks(question, { k }) -> [{ documentId, source, title, chunkIndex, content, score }]
import { pool } from "./pool.js";
import { embed } from "../ingest/embed.js";

export async function searchChunks(question, { k = 5 } = {}) {
  if (!question?.trim()) throw new Error("question is required");

  // Embed the question the same way chunks were embedded, but with the query prefix
  const [queryVector] = await embed(`search_query: ${question}`);

  // <=> is cosine distance (0 = identical); it uses the HNSW index from 001_init.sql
  const { rows } = await pool.query(
    `SELECT c.document_id, d.source, d.title, c.chunk_index, c.content,
            1 - (c.embedding <=> $1::vector) AS score
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     ORDER BY c.embedding <=> $1::vector
     LIMIT $2`,
    [JSON.stringify(queryVector), k],
  );

  return rows.map((r) => ({
    documentId: r.document_id,
    source: r.source,
    title: r.title,
    chunkIndex: r.chunk_index,
    content: r.content,
    score: Number(r.score), // cosine similarity: 1 = same meaning, ~0 = unrelated
  }));
}
