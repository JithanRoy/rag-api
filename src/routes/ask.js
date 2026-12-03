// Step 6: POST /ask  { question, k? } -> { answer, sources }
import { Router } from "express";
import { searchChunks } from "../db/search.js";
import { chat } from "../llm/chat.js";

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

  // 2. Augment: put the retrieved chunks into the prompt as context
  const context = chunks.map((c) => c.content).join("\n\n---\n\n");

  // 3. Generate: ask the chat model to answer using only that context
  const answer = await chat([
    {
      role: "system",
      content:
        "You are a helpful assistant answering customer questions. " +
        "Answer using ONLY facts from the context below. " +
        "You may combine facts from several passages and do simple arithmetic " +
        "(for example, a base price plus an extra). " +
        "Reply directly and naturally, as if talking to the customer. " +
        "Do not mention the context, sources, documents or citations. " +
        "If the context does not contain the answer, say you don't know.\n\n" +
        `Context:\n${context}`,
    },
    { role: "user", content: question },
  ]);

  res.json({
    answer: stripCitations(answer),
    // For debugging: which chunks the answer was based on (not shown to customers)
    sources: chunks.map((c) => ({
      source: c.source,
      title: c.title,
      chunkIndex: c.chunkIndex,
      score: Number(c.score.toFixed(3)),
    })),
  });
});

// Safety net in case the model still adds markers like "[1]", "[1, 2]" or "According to [2],"
function stripCitations(text) {
  return text
    .replace(/\b(according to|as (stated|mentioned) in|based on)\s+(\[\d+(,\s*\d+)*\](\s*(and|,)\s*)?)+,?\s*/gi, "")
    .replace(/\s*\[\d+(,\s*\d+)*\]/g, "")
    .replace(/^\s*(\w)/, (m) => m.toUpperCase())
    .trim();
}
