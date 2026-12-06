// Step 6: POST /ask          { question, history?, k? } -> { answer, searchQuery, sources, pendingToken? }
//         POST /ask/stream   { question, history?, k? } -> NDJSON events (answer word by word)
//         POST /ask/answers  { tokens: [...] } -> owner answers to questions the assistant couldn't answer
// history = earlier turns of this chat, oldest first: [{ role: "user" | "assistant", content }]
// The server stores no conversations; the browser sends the recent turns with every question.
import { Router } from "express";
import { searchChunks } from "../db/search.js";
import { getAnswersByTokens, getClosedTokens, recordUnanswered } from "../db/questions.js";
import { chat, chatStream } from "../llm/chat.js";

export const askRouter = Router();

askRouter.post("/ask", async (req, res) => {
  const input = readInput(req, res);
  if (!input) return;

  // 0. Turn a follow-up like "and with oat milk?" into a full question, so the search can find it
  const searchQuery = await standaloneQuestion(input.question, input.history);

  // 1. Retrieve: find the chunks most related to the question
  const chunks = await searchChunks(searchQuery, { k: input.k });

  // 2 + 3. Augment the prompt with the chunks (and the conversation), then generate the answer
  const answer = chunks.length ? stripCitations(await chat(buildMessages(input, chunks))) : NO_ANSWER;

  // Not in the documents: save the question for the owner and tell the customer
  if (isNoAnswer(answer)) {
    const pendingToken = await saveForOwner(input.question, searchQuery);
    return res.json({ answer: UNKNOWN_REPLY, searchQuery, sources: toSources(chunks), pendingToken });
  }
  res.json({ answer, searchQuery, sources: toSources(chunks) });
});

/**
 * Streaming version. The response is NDJSON (one JSON object per line), sent as soon as each is ready:
 *   {"type":"sources","searchQuery":"...","sources":[...]}   right after the search, before the model starts
 *   {"type":"token","text":"An"}            many of these, one per piece the model writes
 *   {"type":"done","answer":"...","pendingToken"?:"..."}
 *                                           the full cleaned answer at the end; pendingToken is set when the
 *                                           question was passed to the owner (use it with POST /ask/answers)
 *   {"type":"error","error":"..."}          if something fails after streaming has started
 */
askRouter.post("/ask/stream", async (req, res) => {
  const input = readInput(req, res);
  if (!input) return;

  // Errors up to here still become normal JSON errors (400/500), because nothing is sent yet
  const searchQuery = await standaloneQuestion(input.question, input.history);
  const chunks = await searchChunks(searchQuery, { k: input.k });

  res.set({
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-Accel-Buffering": "no", // tell proxies like nginx not to hold the stream back
  });
  res.flushHeaders();
  const send = (event) => res.write(JSON.stringify(event) + "\n");

  send({ type: "sources", searchQuery, sources: toSources(chunks) });

  // If the browser closes the tab or stops the request, stop the model too (saves CPU/GPU)
  const abort = new AbortController();
  res.on("close", () => abort.abort());

  try {
    let answer = "";
    let started = false; // have we decided this is a real answer and started sending it?

    if (chunks.length) {
      for await (const text of chatStream(buildMessages(input, chunks), { signal: abort.signal })) {
        answer += text;
        if (started) {
          send({ type: "token", text });
          continue;
        }
        // Hold back the first few characters until we know whether the model is writing "NO_ANSWER".
        // That marker must never reach the customer.
        const head = answer.trimStart();
        if (NO_ANSWER.startsWith(head)) continue; // could still become NO_ANSWER: keep waiting
        if (head.startsWith(NO_ANSWER)) break; // it is NO_ANSWER: stop the model, nothing more needed
        started = true;
        send({ type: "token", text: head }); // a real answer: send what we held back
      }
    }

    const final = chunks.length ? stripCitations(answer) : NO_ANSWER;
    if (isNoAnswer(final)) {
      const pendingToken = await saveForOwner(input.question, searchQuery);
      send({ type: "done", answer: UNKNOWN_REPLY, pendingToken });
    } else {
      send({ type: "done", answer: final });
    }
  } catch (err) {
    if (abort.signal.aborted) return; // client left; nobody to tell
    console.error(err);
    send({ type: "error", error: "The assistant failed while answering. Please try again." });
  }
  res.end();
});

/**
 * The customer's browser asks: "have any of my passed-on questions been answered?"
 * Public, but you need the random token for a question, which only the asker's browser has.
 * Response: { answers: [{ token, question, answer }], closed: [token...] }  (closed = dismissed by the owner)
 */
askRouter.post("/ask/answers", async (req, res) => {
  const tokens = req.body?.tokens;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!Array.isArray(tokens) || tokens.length > 50 || !tokens.every((t) => typeof t === "string" && UUID.test(t))) {
    return res.status(400).json({ error: "Body must include 'tokens': an array of up to 50 UUID strings" });
  }
  if (tokens.length === 0) return res.json({ answers: [], closed: [] });
  const [answers, closed] = await Promise.all([getAnswersByTokens(tokens), getClosedTokens(tokens)]);
  res.json({ answers, closed });
});

// ---------- Questions the documents can't answer ----------

// The model is told to reply exactly this when the context doesn't contain the answer
const NO_ANSWER = "NO_ANSWER";
const UNKNOWN_REPLY =
  "I'm not sure about that yet, so I've passed your question to the shop team. " +
  "Their answer will appear here in this chat once they reply.";

// True when the model said NO_ANSWER, or (if it ignored that rule) clearly said it doesn't know,
// e.g. "I don't know", "I don't have that information", "The context does not specify..."
function isNoAnswer(answer) {
  const t = answer.trim();
  return (
    t.includes(NO_ANSWER) ||
    /^(i'?m sorry,?\s*(but\s*)?)?(i (don'?t|do not) (know|have (that|this|any|enough) information))/i.test(t) ||
    /\b(the )?(context|documents?|provided information|information provided)\b[^.]{0,40}\b(does not|doesn'?t|do not|don'?t) (specify|mention|contain|include|say|provide|state|cover)/i.test(t)
  );
}

// Save to the owner's queue. A failure here must not break the customer's reply, so it's only logged.
async function saveForOwner(question, searchQuery) {
  try {
    return await recordUnanswered({ question: searchQuery, originalQuestion: question });
  } catch (err) {
    console.error("Could not save unanswered question:", err);
    return null;
  }
}

// ---------- Shared pieces ----------
const MAX_HISTORY = 6; // messages kept (3 question/answer pairs); older ones are dropped
const MAX_HISTORY_CHARS = 1500; // per message, so one long message can't flood the prompt

// Validate the body; on a bad request, send 400 and return null
function readInput(req, res) {
  const question = req.body?.question;
  const k = Math.min(Math.max(Number(req.body?.k) || 5, 1), 20);
  if (typeof question !== "string" || !question.trim()) {
    res.status(400).json({ error: "Body must include a non-empty 'question' string" });
    return null;
  }
  const history = req.body?.history ?? [];
  if (!Array.isArray(history)) {
    res.status(400).json({ error: "'history' must be an array of { role, content }" });
    return null;
  }
  return { question, k, history: cleanHistory(history) };
}

// History comes from the browser, so don't trust it: only "user"/"assistant" roles
// (never "system", which would let a customer rewrite the rules), only strings, size-limited.
function cleanHistory(history) {
  return history
    .filter((m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_HISTORY_CHARS) }));
}

/**
 * Searching for "and with oat milk?" alone finds the wrong chunks. With history, ask the model
 * to rewrite the latest question so it makes sense on its own:
 *   "How much is an iced latte?" ... "and with oat milk?"  ->  "How much is an iced latte with oat milk?"
 * Without history (first question) this is skipped, so it costs nothing.
 */
async function standaloneQuestion(question, history) {
  if (history.length === 0) return question;
  const transcript = history
    .map((m) => `${m.role === "user" ? "Customer" : "Assistant"}: ${m.content}`)
    .join("\n");
  const rewritten = await chat(
    [
      {
        role: "system",
        content:
          "You rewrite a customer's latest message so it can be understood without the conversation.\n" +
          "Rules:\n" +
          "- If the message refers back to the conversation (words like it, that, this, they, one, " +
          "'and with...', 'what about...', 'how much?'), replace those with what they refer to.\n" +
          "- If the message is already complete or starts a NEW topic, return it EXACTLY unchanged. " +
          "Never add words from the conversation to a new topic.\n" +
          "- Do not answer it. Keep the customer's language. Output only the question.\n\n" +
          "Examples:\n" +
          "Conversation: Customer: How much is an iced latte? / Assistant: 330 BDT.\n" +
          "Latest: and with oat milk?  ->  How much is an iced latte with oat milk?\n" +
          "Conversation: Customer: How much is a cappuccino? / Assistant: 300 BDT.\n" +
          "Latest: Do you offer cooking classes?  ->  Do you offer cooking classes?\n" +
          "Conversation: Customer: What time do you open? / Assistant: 8 AM.\n" +
          "Latest: what about Friday?  ->  What time do you open on Friday?\n" +
          "Conversation: Customer: Do you deliver? / Assistant: Yes, within 3 km.\n" +
          "Latest: Is there wifi?  ->  Is there wifi?",
      },
      { role: "user", content: `Conversation:\n${transcript}\n\nLatest: ${question}\n\nRewritten:` },
    ],
    { temperature: 0 },
  );
  // Fall back to the original if the model returns something empty or rambling
  const clean = rewritten.replace(/^.*->\s*/s, "").replace(/^["']|["']$/g, "").trim();
  return clean && clean.length < 500 ? clean : question;
}

// Augment: put the retrieved chunks into the system prompt as context,
// then the earlier turns (so the model knows what "it" means), then the new question
function buildMessages({ question, history }, chunks) {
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
        "If the customer only greets you, thanks you or makes small talk, reply politely in one short sentence. " +
        `If they ask something the context does not answer, reply with exactly ${NO_ANSWER} and nothing else. ` +
        "Use the earlier conversation only to understand what the customer means; " +
        "take facts only from the context, never from earlier answers.\n\n" +
        `Context:\n${context}`,
    },
    ...history,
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
