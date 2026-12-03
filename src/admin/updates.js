// AI-assisted updates: the owner describes a change in plain words,
// the model proposes exact edits, and nothing is saved until the owner applies them.
import { searchChunks } from "../db/search.js";
import { getDocument, getDocuments, updateDocument } from "../db/documents.js";
import { chat } from "../llm/chat.js";

const MAX_CANDIDATES = 3;

// The model must reply with JSON in exactly this shape (Ollama structured output)
const PROPOSAL_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["update", "none"] },
    documentId: { type: "string" },
    summary: { type: "string" },
    edits: {
      type: "array",
      items: {
        type: "object",
        properties: { find: { type: "string" }, replace: { type: "string" } },
        required: ["find", "replace"],
      },
    },
  },
  required: ["action", "documentId", "summary", "edits"],
};

const SYSTEM_PROMPT = `You maintain a shop's knowledge base. The shop owner tells you what has changed.
You get the owner's instruction and some candidate documents, each with an id.

First decide "action":
- "update" ONLY if the owner states a NEW FACT that changes the shop information
  (e.g. "Iced latte is now 330 taka", "We are closed on Monday", "We stopped selling mocha").
- "none" if it is a question ("What are your hours?"), a greeting, unclear, or already true.
  Then return "edits": [] and explain briefly in "summary".

If "update", pick the ONE document the change belongs in and return edits:
{ "action": "update", "documentId": "<id>", "summary": "<one short sentence>", "edits": [ { "find": "...", "replace": "..." } ] }

Rules for edits:
- "find" must be copied EXACTLY, character for character, from the document. Prefer a whole line.
- "replace" is the new version of that text. Keep the same formatting (bullets, currency, style).
- To REMOVE something, use the line as "find" and "" as "replace".
- To ADD a new item, put it next to related items: use the last related line as "find", and as
  "replace" that same line, a newline, then the new line. Example: to add a hot drink, find
  "- Spanish Latte (with condensed milk): 330 BDT" and replace with
  "- Spanish Latte (with condensed milk): 330 BDT\\n- Hazelnut Latte: 340 BDT".
- Only if nothing related exists, use "" as "find" to append at the end.
- Change only what the owner asked for. Never invent other changes.`;

/** Step 1: turn an instruction into a proposal. Does NOT change anything. */
export async function proposeUpdate(instruction) {
  // Find the documents most related to the instruction
  const hits = await searchChunks(instruction, { k: 10 });
  const candidateIds = [...new Set(hits.map((h) => h.documentId))].slice(0, MAX_CANDIDATES);
  const candidates = (await getDocuments(candidateIds)).filter((d) => d.content);

  if (candidates.length === 0) {
    return { documentId: null, summary: "There are no editable documents yet. Add one first.", edits: [] };
  }

  const docsText = candidates
    .map((d) => `### Document id="${d.id}" (${d.title ?? d.source})\n${d.content}`)
    .join("\n\n");

  const reply = await chat(
    [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `Owner's instruction: ${instruction}\n\nCandidate documents:\n\n${docsText}` },
    ],
    { format: PROPOSAL_SCHEMA, temperature: 0 },
  );

  let proposal;
  try {
    proposal = JSON.parse(reply);
  } catch {
    throw new Error("The model returned invalid JSON; please try rephrasing.");
  }

  if (proposal.action !== "update") {
    return { documentId: null, summary: proposal.summary || "That doesn't look like a change.", edits: [] };
  }

  const doc = candidates.find((d) => String(d.id) === String(proposal.documentId));
  if (!doc) {
    return { documentId: null, summary: proposal.summary || "Couldn't tell which document to change.", edits: [] };
  }

  // Check every edit against the real text, and snap near-misses to the exact line
  const edits = [];
  const problems = [];
  for (const e of proposal.edits ?? []) {
    if (e.find === "" && e.replace.trim() === "") continue; // no-op
    const exact = locate(doc.content, e.find);
    if (exact === null) {
      problems.push(`Couldn't find this text in the document: "${e.find}"`);
      continue;
    }
    if (exact === e.replace) continue; // nothing actually changes
    edits.push({ find: exact, replace: e.replace });
  }

  return {
    documentId: doc.id,
    source: doc.source,
    title: doc.title,
    summary: proposal.summary,
    edits,
    problems,
  };
}

/** Step 2: apply edits the owner approved, then re-chunk and re-embed. */
export async function applyUpdate({ documentId, edits }) {
  const doc = await getDocument(documentId);
  if (!doc) throw httpError(404, "Document not found");
  if (doc.content == null) throw httpError(409, "This document has no stored text; re-ingest it first");

  const newText = applyEdits(doc.content, edits);
  if (newText === doc.content) throw httpError(400, "These edits don't change anything");

  const result = await updateDocument(documentId, { text: newText });
  return { ...result, content: newText };
}

// Apply edits in order. Each "find" must exist in the current text ("" means append).
export function applyEdits(content, edits) {
  let text = content;
  for (const { find, replace } of edits) {
    if (find === "") {
      text = text.replace(/\s*$/, "") + "\n" + replace + "\n";
      continue;
    }
    const exact = locate(text, find);
    if (exact === null) throw httpError(409, `Text not found (the document may have changed): "${find}"`);
    const i = text.indexOf(exact);
    let end = i + exact.length;
    // Removing a whole line? Also remove its line break so no blank line is left behind
    if (replace === "" && text[end] === "\n" && (i === 0 || text[i - 1] === "\n")) end++;
    text = text.slice(0, i) + replace + text.slice(end);
  }
  return text;
}

// Return the exact text in `content` that `find` refers to, or null.
// Tries an exact match first, then a whole line that matches ignoring spaces/bullets/case.
function locate(content, find) {
  if (find === "") return "";
  if (content.includes(find)) return find;

  const norm = (s) => s.replace(/^[\s\-*•]+/, "").replace(/\s+/g, " ").trim().toLowerCase();
  const target = norm(find);
  if (!target) return null;
  const lines = content.split("\n");
  const match = lines.find((l) => norm(l) === target) ?? lines.find((l) => norm(l).includes(target));
  return match ?? null;
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
