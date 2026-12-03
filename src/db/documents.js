// Read / update / delete stored documents (used by the admin API)
import { pool } from "./pool.js";
import { insertDocument } from "../ingest/store.js";

export async function listDocuments() {
  const { rows } = await pool.query(
    `SELECT d.id, d.source, d.title, d.updated_at,
            (d.content IS NOT NULL) AS editable,
            count(c.id)::int AS chunk_count
     FROM documents d
     LEFT JOIN chunks c ON c.document_id = d.id
     GROUP BY d.id
     ORDER BY d.source`,
  );
  return rows.map((r) => ({
    id: r.id,
    source: r.source,
    title: r.title,
    chunkCount: r.chunk_count,
    editable: r.editable,
    updatedAt: r.updated_at,
  }));
}

export async function getDocument(id) {
  const { rows } = await pool.query(
    "SELECT id, source, title, content, updated_at FROM documents WHERE id = $1",
    [id],
  );
  const r = rows[0];
  return r && { id: r.id, source: r.source, title: r.title, content: r.content, updatedAt: r.updated_at };
}

export async function getDocuments(ids) {
  const { rows } = await pool.query(
    "SELECT id, source, title, content FROM documents WHERE id = ANY($1::bigint[])",
    [ids],
  );
  return rows;
}

// Replace a document's text: re-chunks and re-embeds it (keeps its source)
export async function updateDocument(id, { title, text }) {
  const doc = await getDocument(id);
  if (!doc) return null;
  return insertDocument({ source: doc.source, title: title ?? doc.title, text });
}

export async function deleteDocument(id) {
  const { rowCount } = await pool.query("DELETE FROM documents WHERE id = $1", [id]); // chunks cascade
  return rowCount > 0;
}
