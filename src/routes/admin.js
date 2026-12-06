// Admin API: everything here requires the x-admin-key header
import { Router } from "express";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { listDocuments, getDocument, updateDocument, deleteDocument } from "../db/documents.js";
import { answerQuestion, countOpenQuestions, dismissQuestion, listQuestions } from "../db/questions.js";
import { proposeUpdate, applyUpdate } from "../admin/updates.js";

export const adminRouter = Router();
adminRouter.use("/api/admin", requireAdmin);

const isId = (id) => /^\d+$/.test(id);

// Lets the admin page check that a key is correct
adminRouter.get("/api/admin/check", (_req, res) => res.json({ ok: true }));

// ----- AI-assisted updates -----

adminRouter.post("/api/admin/propose", async (req, res) => {
  const instruction = req.body?.instruction;
  if (typeof instruction !== "string" || !instruction.trim()) {
    return res.status(400).json({ error: "Body must include a non-empty 'instruction' string" });
  }
  res.json(await proposeUpdate(instruction.trim()));
});

adminRouter.post("/api/admin/apply", async (req, res) => {
  const { documentId, edits } = req.body ?? {};
  const validEdits =
    Array.isArray(edits) &&
    edits.length > 0 &&
    edits.every((e) => typeof e?.find === "string" && typeof e?.replace === "string");
  if (!isId(String(documentId)) || !validEdits) {
    return res.status(400).json({ error: "Body must include 'documentId' and a non-empty 'edits' array of { find, replace }" });
  }
  try {
    res.json(await applyUpdate({ documentId: String(documentId), edits }));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

// ----- Manual document management -----

adminRouter.get("/api/admin/documents", async (_req, res) => {
  res.json(await listDocuments());
});

adminRouter.get("/api/admin/documents/:id", async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: "Invalid id" });
  const doc = await getDocument(req.params.id);
  if (!doc) return res.status(404).json({ error: "Document not found" });
  res.json(doc);
});

adminRouter.put("/api/admin/documents/:id", async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: "Invalid id" });
  const { title, text } = req.body ?? {};
  if (typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: "Body must include a non-empty 'text' string" });
  }
  const result = await updateDocument(req.params.id, { title, text });
  if (!result) return res.status(404).json({ error: "Document not found" });
  res.json(result);
});

adminRouter.delete("/api/admin/documents/:id", async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: "Invalid id" });
  const deleted = await deleteDocument(req.params.id);
  if (!deleted) return res.status(404).json({ error: "Document not found" });
  res.status(204).end();
});

// ----- Unanswered customer questions -----

// ?status=open (default) | answered | dismissed. openCount is for the badge on the tab.
adminRouter.get("/api/admin/questions", async (req, res) => {
  const status = req.query.status ?? "open";
  if (!["open", "answered", "dismissed"].includes(status)) {
    return res.status(400).json({ error: "status must be open, answered or dismissed" });
  }
  const [questions, openCount] = await Promise.all([listQuestions(status), countOpenQuestions()]);
  res.json({ openCount, questions });
});

// The owner's answer becomes a new document, so the assistant answers it for everyone from now on
adminRouter.post("/api/admin/questions/:id/answer", async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: "Invalid id" });
  const answer = req.body?.answer;
  if (typeof answer !== "string" || !answer.trim()) {
    return res.status(400).json({ error: "Body must include a non-empty 'answer' string" });
  }
  try {
    const result = await answerQuestion(req.params.id, answer);
    if (!result) return res.status(404).json({ error: "Question not found" });
    res.json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

adminRouter.post("/api/admin/questions/:id/dismiss", async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: "Invalid id" });
  if (!(await dismissQuestion(req.params.id))) {
    return res.status(404).json({ error: "No open question with this id" });
  }
  res.status(204).end();
});
