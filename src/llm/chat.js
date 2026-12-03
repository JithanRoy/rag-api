// Shared helper for Ollama's /api/chat
const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";
const CHAT_MODEL = process.env.CHAT_MODEL ?? "qwen2.5:7b";

/**
 * Send messages to the chat model and return its reply text.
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
