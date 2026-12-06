// Step 6: POST /ask         { question, k? } -> { answer, sources }        (whole answer at once)
//         POST /ask/stream  { question, k? } -> NDJSON events               (answer word by word)
import { Router } from "express";
import { searchChunks } from "../db/search.js";
import { chat, chatStream } from "../llm/chat.js";

export const askRouter = Router();

askRouter.post("/ask", async (req, res) => {
  const input = readInput(req, res);
  if (!input) return;

  // 1. Retrieve: find the chunks most related to the question
  const chunks = await searchChunks(input.question, { k: input.k });
  if (chunks.length === 0) return res.json({ answer: NO_DOCS, sources: [] });

  // 2 + 3. Augment the prompt with the chunks, then generate the answer
  const answer = await chat(buildMessages(input.question, chunks));
  res.json({ answer: stripCitations(answer), sources: toSources(chunks) });
});

/**
 * Streaming version. The response is NDJSON (one JSON object per line), sent as soon as each is ready:
 *   {"type":"sources","sources":[...]}      right after the search, before the model starts
 *   {"type":"token","text":"An"}            many of these, one per piece the model writes
 *   {"type":"done","answer":"..."}          the full cleaned answer at the end
 *   {"type":"error","error":"..."}          if something fails after streaming has started
 */
askRouter.post("/ask/stream", async (req, res) => {
  const input = readInput(req, res);
  if (!input) return;

  // Errors up to here still become normal JSON errors (400/500), because nothing is sent yet
  const chunks = await searchChunks(input.question, { k: input.k });

  res.set({
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-Accel-Buffering": "no", // tell proxies like nginx not to hold the stream back
  });
  res.flushHeaders();
  const send = (event) => res.write(JSON.stringify(event) + "\n");

  send({ type: "sources", sources: toSources(chunks) });
  if (chunks.length === 0) {
    send({ type: "done", answer: NO_DOCS });
    return res.end();
  }

  // If the browser closes the tab or stops the request, stop the model too (saves CPU/GPU)
  const abort = new AbortController();
  res.on("close", () => abort.abort());

  let answer = "";
  try {
    for await (const text of chatStream(buildMessages(input.question, chunks), { signal: abort.signal })) {
      answer += text;
      send({ type: "token", text });
    }
    send({ type: "done", answer: stripCitations(answer) });
  } catch (err) {
    if (abort.signal.aborted) return; // client left; nobody to tell
    console.error(err);
    send({ type: "error", error: "The assistant failed while answering. Please try again." });
  }
  res.end();
});

// ---------- Shared pieces ----------
const NO_DOCS = "I don't have any documents to answer from yet.";

// Validate the body; on a bad request, send 400 and return null
function readInput(req, res) {
  const question = req.body?.question;
  const k = Math.min(Math.max(Number(req.body?.k) || 5, 1), 20);
  if (typeof question !== "string" || !question.trim()) {
    res.status(400).json({ error: "Body must include a non-empty 'question' string" });
    return null;
  }
  return { question, k };
}

// Augment: put the retrieved chunks into the system prompt as context
function buildMessages(question, chunks) {
  const context = chunks.map((c) => c.content).join("\n\n---\n\n");
  return [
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
  ];
}

// For debugging: which chunks the answer was based on
function toSources(chunks) {
  return chunks.map((c) => ({
    source: c.source,
    title: c.title,
    chunkIndex: c.chunkIndex,
    score: Number(c.score.toFixed(3)),
  }));
}

// Safety net in case the model still adds markers like "[1]", "[1, 2]" or "According to [2],"
function stripCitations(text) {
  return text
    .replace(/\b(according to|as (stated|mentioned) in|based on)\s+(\[\d+(,\s*\d+)*\](\s*(and|,)\s*)?)+,?\s*/gi, "")
    .replace(/\s*\[\d+(,\s*\d+)*\]/g, "")
    .replace(/^\s*(\w)/, (m) => m.toUpperCase())
    .trim();
}
