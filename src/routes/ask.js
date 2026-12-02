// Step 6: POST /ask  { question, k? } -> { answer, sources }
import { Router } from "express";
import { searchChunks } from "../db/search.js";

const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";
const CHAT_MODEL = process.env.CHAT_MODEL ?? "llama3.2";

export const askRouter = Router();

askRouter.post("/ask", async (req, res) => {
  const question = req.body?.question;
  const k = Math.min(Math.max(Number(req.body?.k) || 5, 1), 20);

  if (typeof question !== "string" || !question.trim()) {
    return res.status(400).json({ error: "Body must include a non-empty 'question' string" });
  }

  // 1. Retrieve: find the chunks most related to the question
  const chunks = await searchChunks(question, { k });
  if (chunks.length === 0) {
    return res.json({ answer: "I don't have any documents to answer from yet.", sources: [] });
  }

  // 2. Augment: number each chunk so the model can cite it as [1], [2], ...
  const context = chunks
    .map((c, i) => `[${i + 1}] (source: ${c.source})\n${c.content}`)
    .join("\n\n");

  // 3. Generate: ask the chat model to answer using only that context
  const answer = await chat([
    {
      role: "system",
      content:
        "You are a helpful assistant answering customer questions. " +
        "Answer using ONLY facts from the numbered context below. " +
        "You may combine facts from several passages and do simple arithmetic " +
        "(for example, a base price plus an extra). " +
        "Cite the sources you used like [1] or [2]. " +
        "If the context does not contain the answer, say you don't know.\n\n" +
        `Context:\n${context}`,
    },
    { role: "user", content: question },
  ]);

  res.json({
    answer,
    sources: chunks.map((c, i) => ({
      ref: i + 1,
      source: c.source,
      title: c.title,
      chunkIndex: c.chunkIndex,
      score: Number(c.score.toFixed(3)),
    })),
  });
});

async function chat(messages) {
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: CHAT_MODEL, messages, stream: false, options: { temperature: 0.2 } }),
  });
  if (!res.ok) throw new Error(`Ollama chat failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return data.message.content.trim();
}
