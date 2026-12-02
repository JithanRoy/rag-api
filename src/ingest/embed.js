// Step 3: embed(...)
// Step 3: embed(texts) -> number[][]

const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";
const EMBED_MODEL = process.env.EMBED_MODEL ?? "nomic-embed-text";
const DIMENSIONS = 768; // must match VECTOR(768) in 001_init.sql

/**
 * Embed one string or an array of strings.
 * Always returns an array of vectors (one per input), in the same order.
 */
export async function embed(input) {
  const texts = Array.isArray(input) ? input : [input];
  if (texts.length === 0) return [];

  const res = await fetch(`${OLLAMA_URL}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
  });

  if (!res.ok) {
    throw new Error(`Ollama embed failed: ${res.status} ${await res.text()}`);
  }

  const { embeddings } = await res.json();

  if (embeddings.length !== texts.length) {
    throw new Error(`Expected ${texts.length} embeddings, got ${embeddings.length}`);
  }
  for (const v of embeddings) {
    if (v.length !== DIMENSIONS) {
      throw new Error(`Expected ${DIMENSIONS} dimensions, got ${v.length}`);
    }
  }

  return embeddings;
}