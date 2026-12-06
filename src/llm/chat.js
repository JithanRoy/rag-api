// Shared helpers for Ollama's /api/chat
const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";
const CHAT_MODEL = process.env.CHAT_MODEL ?? "qwen2.5:7b";

/**
 * Send messages to the chat model and return its whole reply text at once.
 * Pass `format` (a JSON schema) to force the reply to be JSON matching it.
 */
export async function chat(messages, { format, temperature = 0.2 } = {}) {
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: CHAT_MODEL,
      messages,
      stream: false,
      ...(format && { format }),
      options: { temperature },
    }),
  });
  if (!res.ok) throw new Error(`Ollama chat failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return data.message.content.trim();
}

/**
 * Same as chat(), but yields the reply piece by piece as the model writes it.
 * Usage: for await (const piece of chatStream(messages)) { ... }
 *
 * With stream: true, Ollama sends NDJSON: one JSON object per line, e.g.
 *   {"message":{"content":"An"},"done":false}
 *   {"message":{"content":" iced"},"done":false}
 *   ...
 *   {"done":true, ...}
 * Pass `signal` (from an AbortController) to stop generating early.
 */
export async function* chatStream(messages, { temperature = 0.2, signal } = {}) {
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: CHAT_MODEL, messages, stream: true, options: { temperature } }),
    signal,
  });
  if (!res.ok) throw new Error(`Ollama chat failed: ${res.status} ${await res.text()}`);

  const decoder = new TextDecoder();
  let buffer = "";
  // res.body arrives in network chunks that don't line up with lines,
  // so collect text and only parse complete lines
  for await (const bytes of res.body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop(); // last piece may be an incomplete line
    for (const line of lines) {
      if (!line.trim()) continue;
      const data = JSON.parse(line);
      if (data.error) throw new Error(`Ollama chat failed: ${data.error}`);
      if (data.message?.content) yield data.message.content;
      if (data.done) return;
    }
  }
}
