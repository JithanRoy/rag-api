// POST /ingest  { source, title?, text } -> { documentId, chunkCount }
import { Router } from "express";
import { insertDocument } from "../ingest/store.js";

export const ingestRouter = Router();

ingestRouter.post("/ingest", async (req, res) => {
  const { source, title, text } = req.body ?? {};

  if (typeof source !== "string" || !source.trim()) {
    return res.status(400).json({ error: "Body must include a non-empty 'source' string" });
  }
  if (typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: "Body must include a non-empty 'text' string" });
  }

  const result = await insertDocument({ source: source.trim(), title: title ?? null, text });
  res.status(201).json(result);
});
