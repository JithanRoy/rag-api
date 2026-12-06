// Unanswered questions: customers' questions the documents couldn't answer, waiting for the owner.
import { pool } from "./pool.js";
import { insertDocument } from "../ingest/store.js";

const MAX_OPEN = 500; // stop recording new ones past this, so spam can't fill the table forever
const MAX_LENGTH = 500; // characters kept per question

/**
 * Save a question the assistant couldn't answer. If the same question (any upper/lower case) is
 * already open, count it again instead of adding a duplicate.
 * Returns the row's token (the customer's browser keeps it to check for the answer), or null if the queue is full.
 */
export async function recordUnanswered({ question, originalQuestion }) {
  const { rows } = await pool.query(
    `INSERT INTO unanswered_questions (question, original_question)
     SELECT $1, $2
     WHERE (SELECT count(*) FROM unanswered_questions WHERE status = 'open') < $3
     ON CONFLICT ((lower(question))) WHERE status = 'open'
     DO UPDATE SET ask_count = unanswered_questions.ask_count + 1, last_asked_at = now()
     RETURNING token`,
    [question.trim().slice(0, MAX_LENGTH), originalQuestion.trim().slice(0, MAX_LENGTH), MAX_OPEN],
  );
  return rows[0]?.token ?? null;
}

// For the admin page. status: "open" | "answered" | "dismissed"
export async function listQuestions(status = "open") {
  const { rows } = await pool.query(
    `SELECT id, question, original_question, ask_count, status, answer, document_id,
            created_at, last_asked_at, answered_at
     FROM unanswered_questions
     WHERE status = $1
     ORDER BY ask_count DESC, last_asked_at DESC
     LIMIT 200`,
    [status],
  );
  return rows.map((r) => ({
    id: r.id,
    question: r.question,
    originalQuestion: r.original_question,
    askCount: r.ask_count,
    status: r.status,
    answer: r.answer,
    documentId: r.document_id,
    createdAt: r.created_at,
    lastAskedAt: r.last_asked_at,
    answeredAt: r.answered_at,
  }));
}

export async function countOpenQuestions() {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM unanswered_questions WHERE status = 'open'");
  return rows[0].n;
}

/**
 * The owner answers a question. The question + answer are saved as a small document
 * (source "owner-answers/<id>"), chunked and embedded like any other, so the chat assistant
 * can answer it for every customer from now on. It also appears in the admin Documents tab.
 * Returns null if not found; throws { status: 409 } if it isn't open any more.
 */
export async function answerQuestion(id, answer) {
  const { rows } = await pool.query("SELECT id, question, status FROM unanswered_questions WHERE id = $1", [id]);
  const q = rows[0];
  if (!q) return null;
  if (q.status !== "open") throw Object.assign(new Error(`This question is already ${q.status}`), { status: 409 });

  const { documentId, chunkCount } = await insertDocument({
    source: `owner-answers/${q.id}`,
    title: `Owner answer: ${q.question.slice(0, 120)}`,
    text: `Question: ${q.question}\nAnswer: ${answer.trim()}`,
  });

  await pool.query(
    `UPDATE unanswered_questions
     SET status = 'answered', answer = $2, document_id = $3, answered_at = now()
     WHERE id = $1`,
    [id, answer.trim(), documentId],
  );
  return { id: q.id, documentId, chunkCount };
}

// The owner decides a question shouldn't be answered (spam, off-topic). Returns false if not open.
export async function dismissQuestion(id) {
  const { rowCount } = await pool.query(
    "UPDATE unanswered_questions SET status = 'dismissed' WHERE id = $1 AND status = 'open'",
    [id],
  );
  return rowCount > 0;
}

/**
 * For the customer's browser: which of these tokens have been answered?
 * Only answered ones are returned; unknown or still-open tokens are simply left out.
 */
export async function getAnswersByTokens(tokens) {
  const { rows } = await pool.query(
    `SELECT token, original_question, answer
     FROM unanswered_questions
     WHERE token = ANY($1::uuid[]) AND status = 'answered'`,
    [tokens],
  );
  return rows.map((r) => ({ token: r.token, question: r.original_question, answer: r.answer }));
}

// Tokens that were dismissed, so the browser can stop waiting for them
export async function getClosedTokens(tokens) {
  const { rows } = await pool.query(
    "SELECT token FROM unanswered_questions WHERE token = ANY($1::uuid[]) AND status = 'dismissed'",
    [tokens],
  );
  return rows.map((r) => r.token);
}
