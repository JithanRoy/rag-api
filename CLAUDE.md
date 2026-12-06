# rag-api

A learning project: a small RAG (retrieval-augmented generation) API built step by step in Node.js.
Documents are chunked, embedded with a local Ollama model, stored in Postgres + pgvector, and
searched by vector similarity to answer questions with a local chat model.

## How to work with the user
- The user is learning. Build one step at a time, in the order below.
- Write the code into the step's file yourself (don't just paste it in chat), test it, then explain
  briefly what the file does and why it's built that way. Keep explanations plain and short.
- After each step, say what the next step is.

## Stack
- Node 22, ES modules (`"type": "module"`), plain JavaScript, no TypeScript, no test framework yet.
- `express` 5 for HTTP, `pg` for Postgres. Use the built-in `fetch` for Ollama; don't add an SDK.
- The user runs scripts with `bun run <script>`; `npm run <script>` works too. Both use `node --env-file=.env`.

## Services
| Service | Where | Notes |
|---|---|---|
| Postgres 17 + pgvector | `localhost:5434`, db `rag`, user `rag` / pw `rag` | `docker compose up -d` (service `db`, container `rag-api-db-1`) |
| Ollama | `http://localhost:11434` | models: `nomic-embed-text` (768-dim embeddings), `qwen2.5:7b` (chat, `CHAT_MODEL`; `llama3.2` also installed) |

Other Postgres servers also run on this machine: local PG18 on **5432** and the `my-postgres` container on
**5433**. They are NOT this project's database. If something "shows nothing" or authentication fails, check the port first.
The user browses the DB in DBeaver (connection: localhost:5434 / rag / rag).

`.env` keys: `DATABASE_URL`, `OLLAMA_URL`, `EMBED_MODEL`, `CHAT_MODEL`, `PORT`, `ADMIN_KEY`. The names are case-sensitive.

## Commands
```bash
docker compose up -d          # start the database
bun run migrate               # apply pending migrations/*.sql in order (tracked in schema_migrations)
bun run dev                   # start the API with --watch (src/server.js)
bun run ingest data/shop      # load every .md/.txt in a folder (scripts/ingest.js); source = relative path
docker compose exec db psql -U rag -d rag   # SQL shell
```

## Schema (migrations/)
- `documents(id, source UNIQUE, title, content, created_at, updated_at)`: `source` is a file path or URL;
  `content` = full original text (added in 002, needed for admin editing)
- `chunks(id, document_id → documents ON DELETE CASCADE, chunk_index, content, embedding VECTOR(768), created_at)`,
  `UNIQUE(document_id, chunk_index)`, HNSW index with `vector_cosine_ops`
- `unanswered_questions(id, token UUID, question, original_question, ask_count, status open|answered|dismissed,
  answer, document_id → documents, created_at, last_asked_at, answered_at)` (003): partial unique index on
  `lower(question) WHERE status='open'` so repeats bump `ask_count`

## Build steps and status
| Step | File | Function | Status |
|---|---|---|---|
| 1 | `src/db/migrate.js`, `migrations/001_init.sql` | `runMigration(pool, filePath)` | ✅ done |
| 2 | `src/ingest/chunk.js` | `chunkText(text, { size=1000, overlap=200 })` → `string[]` | ✅ done |
| 3 | `src/ingest/embed.js` | `embed(string \| string[])` → `number[][]` (checks 768 dims) | ✅ done |
| 4 | `src/ingest/store.js` | `insertDocument({ source, title, text })` → `{ documentId, chunkCount }` | ✅ done |
| 5 | `src/db/search.js` | `searchChunks(question, { k=5 })` → `[{ documentId, source, title, chunkIndex, content, score }]` | ✅ done |
| 6 | `src/routes/ask.js` | `POST /ask { question, k? }` → `{ answer, sources }` (Ollama `/api/chat`; answer is plain text, no [n] markers) | ✅ done |
| 7 | `src/routes/ask.js`, `src/llm/chat.js` | `POST /ask/stream` → NDJSON events `sources`, `token`…, `done`/`error` (`chatStream()` async generator over Ollama `stream: true`) | ✅ done |
| 8 | `src/routes/ask.js`, `public/js/chat.js` | Conversation memory: browser sends `history` (last 6 msgs); server rewrites follow-ups into a standalone `searchQuery` before searching | ✅ done |
| 9 | `migrations/003_unanswered_questions.sql`, `src/db/questions.js` | Unanswered questions: model replies `NO_ANSWER` → question queued, customer gets `pendingToken`; owner answers → `owner-answers/<id>` document; `POST /ask/answers` returns it to the customer | ✅ done |
| — | `src/server.js` | Express entry point, `GET /health`, error handler, graceful shutdown (PORT 4100) | ✅ done |
| — | `src/routes/ingest.js` | 🔒 `POST /ingest { source, title?, text }` → `{ documentId, chunkCount }` | ✅ done |
| — | `src/openapi.js` | Swagger UI at `http://localhost:4100/docs` (Authorize button for admin key) | ✅ done |
| — | `public/index.html` + `css/chat.css` + `js/chat.js` | Customer chat page at `http://localhost:4100/` (calls `POST /ask/stream` and renders tokens live, served by `express.static`) | ✅ done |
| — | `src/middleware/requireAdmin.js` | Checks `x-admin-key` header against `ADMIN_KEY` (timing-safe) | ✅ done |
| — | `src/db/documents.js` | list / get / update (re-ingest) / delete documents | ✅ done |
| — | `src/llm/chat.js` | Shared Ollama `/api/chat` helper (optional JSON-schema `format`) | ✅ done |
| — | `src/admin/updates.js` | AI updates: `proposeUpdate(instruction)` → find/replace edits (saves nothing); `applyUpdate({ documentId, edits })` | ✅ done |
| — | `src/routes/admin.js` | 🔒 `/api/admin/{check, propose, apply, documents[/:id], questions[/:id/answer\|dismiss]}` | ✅ done |
| — | `public/admin/index.html` + `css/admin.css` + `js/admin.js` | Owner admin page at `/admin/`: "Update with AI" (propose → review diff → Apply), "Customer questions" (answer/dismiss, badge) + document editor | ✅ done |

Frontend (`public/`): plain HTML + CSS + browser JS, no framework or build step. Keep markup, styles and scripts in
separate files: `css/theme.css` holds the shared color tokens (light/dark) and base styles, and each page has its own
`css/<page>.css` and `js/<page>.js` (loaded with `defer`). Use absolute paths (`/css/...`, `/js/...`).
Insert model or user text with `textContent`, never `innerHTML`.

Roles: customers only ask (`/`, `POST /ask` is public). Only the owner changes data, via the admin key (🔒).
Never let customer input write to the knowledge base (data poisoning). Unanswered questions go to a separate queue;
only the owner's answer becomes a document.

When adding or changing an endpoint, update `src/openapi.js` too. The user tests through Swagger UI.

## Conventions and gotchas
- **Conversation memory:** the server is stateless. `history` is untrusted: only `user`/`assistant` roles, last 6, 1500 chars each.
  The follow-up rewriter prompt has few-shot examples; without them qwen merged new topics into the old one
  ("cooking classes?" → "large cappuccino?"). Facts must come from context, not earlier answers.
- **NO_ANSWER:** `/ask/stream` holds back the first tokens until it knows the reply isn't `NO_ANSWER`, so the marker never
  reaches the customer. `isNoAnswer()` also catches "I don't know" / "the context does not specify…" (the model doesn't
  always follow the rule); in that case the streamed text is replaced by the "passed to the team" reply in `done`.
- Customers' pending tokens live in `localStorage` (`rag-pending-questions`); the chat page polls `/ask/answers` every 20 s.
- **Streaming:** `/ask/stream` sends NDJSON over a POST (EventSource only does GET). Errors before the first byte are normal
  JSON 400/500; after headers are sent, failures become an `error` event. Client disconnect aborts the Ollama request.
  The browser hides `[1]` markers while streaming; the `done` event carries the server-cleaned answer.
- **nomic-embed-text prefixes:** use `search_document: ` on chunks when storing and `search_query: `
  on questions when searching. Retrieval is noticeably worse without them.
- **Vectors to pg:** pass `JSON.stringify(vector)` (`'[0.1,...]'`); for many rows use
  `unnest($n::vector[])` with an array of those strings.
- **Cosine distance:** `embedding <=> $1::vector`, which matches the HNSW `vector_cosine_ops` index. Similarity = `1 - distance`.
- `BIGINT` ids come back from `pg` as strings; that's fine.
- Call Ollama (slow) **before** opening a DB transaction; don't hold a connection open while it runs.
- Shared pool lives in `src/db/pool.js`. Scripts that run standalone must `await pool.end()` so the process can exit.
- Re-ingesting a `source` upserts the document and replaces its chunks.
- `data/shop/*.md` is a fictional demo shop ("Corner Bean Café", Dhaka, prices in BDT) used to try Q&A.
- After admin edits, the DB is the source of truth. The files in `data/shop/` are NOT updated, so
  re-running `bun run ingest data/shop` overwrites admin edits (Iced Latte is 330 in the DB, 310 in the file).
- AI update proposals use `temperature: 0` and an `action: update|none` field so questions and greetings don't produce edits.
  `locate()` snaps near-miss `find` text to the exact line; apply re-checks it and returns 409 if the text changed.
- Chat model is `qwen2.5:7b` (switched from `llama3.2` 3B, which failed at combining facts/arithmetic).
  Hardware: Core Ultra 7 155H, 32 GB RAM, RTX 2050 (4 GB). Model runs ~80% on GPU; first request after idle ~50s (load), then ~6–20s.
