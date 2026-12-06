// OpenAPI 3 spec for Swagger UI (served at /docs)

const Source = {
  type: "object",
  properties: {
    source: { type: "string", example: "test://cats" },
    title: { type: "string", nullable: true, example: "Cats" },
    chunkIndex: { type: "integer", example: 0 },
    score: { type: "number", example: 0.822, description: "Cosine similarity, 0–1 (higher = more relevant)" },
  },
};

const Error = {
  type: "object",
  properties: { error: { type: "string" } },
};

const Unauthorized = { description: "Missing or wrong admin key", content: { "application/json": { schema: Error } } };

const Edit = {
  type: "object",
  required: ["find", "replace"],
  properties: {
    find: { type: "string", description: "Exact existing text (\"\" = append at the end)" },
    replace: { type: "string", description: "New text (\"\" = remove)" },
  },
};

const Proposal = {
  type: "object",
  properties: {
    documentId: { type: "string", nullable: true, description: "null when no change is suggested" },
    source: { type: "string" },
    title: { type: "string", nullable: true },
    summary: { type: "string" },
    edits: { type: "array", items: Edit },
    problems: { type: "array", items: { type: "string" }, description: "Edits the model suggested that didn't match the text" },
  },
};

export const openapi = {
  openapi: "3.0.3",
  info: {
    title: "rag-api",
    version: "1.0.0",
    description:
      "Local RAG API. **Ingest** a document, then **ask** questions about it. " +
      "Embeddings: `nomic-embed-text`; answers: `qwen2.5:7b` (both via Ollama).\n\n" +
      "Endpoints marked 🔒 need the admin key: click **Authorize** and paste `ADMIN_KEY` from `.env`.",
  },
  tags: [
    { name: "RAG" },
    { name: "Admin: AI updates", description: "Describe a change in plain words → review the proposal → apply it" },
    { name: "Admin: documents" },
    {
      name: "Admin: customer questions",
      description: "Questions the assistant couldn't answer. Answering one adds it to the knowledge base.",
    },
    { name: "System" },
  ],
  components: {
    securitySchemes: {
      adminKey: { type: "apiKey", in: "header", name: "x-admin-key", description: "ADMIN_KEY from .env" },
    },
  },
  paths: {
    "/ingest": {
      post: {
        tags: ["Admin: documents"],
        security: [{ adminKey: [] }],
        summary: "🔒 Add or replace a document",
        description:
          "Chunks the text, embeds every chunk and stores it. " +
          "Sending the same `source` again replaces that document's chunks.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["source", "text"],
                properties: {
                  source: { type: "string", description: "Unique id: a file path or URL", example: "notes://coffee" },
                  title: { type: "string", example: "Coffee notes" },
                  text: {
                    type: "string",
                    example:
                      "Espresso is brewed by forcing hot water through finely ground coffee at about 9 bar of pressure. " +
                      "A standard shot takes 25 to 30 seconds. Cold brew steeps coarse grounds in cold water for 12 to 24 hours.",
                  },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: "Stored",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    documentId: { type: "string", example: "3" },
                    chunkCount: { type: "integer", example: 1 },
                  },
                },
              },
            },
          },
          400: { description: "Missing source or text", content: { "application/json": { schema: Error } } },
          401: Unauthorized,
        },
      },
    },
    "/api/admin/propose": {
      post: {
        tags: ["Admin: AI updates"],
        security: [{ adminKey: [] }],
        summary: "🔒 Step 1: describe a change, get proposed edits (saves nothing)",
        description:
          "Finds the related document and asks the model for exact `find` → `replace` edits. " +
          "Questions or unclear instructions return `edits: []`. Send the result to `/api/admin/apply` to save it.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["instruction"],
                properties: { instruction: { type: "string", example: "Iced latte is now 330 taka" } },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Proposal",
            content: {
              "application/json": {
                schema: Proposal,
                example: {
                  documentId: "6",
                  source: "data/shop/menu.md",
                  title: "Corner Bean Café: Menu and Prices",
                  summary: "Updated the price of Iced Latte to 330 BDT.",
                  edits: [{ find: "- Iced Latte: 310 BDT", replace: "- Iced Latte: 330 BDT" }],
                  problems: [],
                },
              },
            },
          },
          400: { description: "Missing instruction", content: { "application/json": { schema: Error } } },
          401: Unauthorized,
        },
      },
    },
    "/api/admin/apply": {
      post: {
        tags: ["Admin: AI updates"],
        security: [{ adminKey: [] }],
        summary: "🔒 Step 2: apply approved edits (re-chunks and re-embeds)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["documentId", "edits"],
                properties: { documentId: { type: "string" }, edits: { type: "array", items: Edit } },
              },
              example: { documentId: "6", edits: [{ find: "- Iced Latte: 310 BDT", replace: "- Iced Latte: 330 BDT" }] },
            },
          },
        },
        responses: {
          200: {
            description: "Saved",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { documentId: { type: "string" }, chunkCount: { type: "integer" }, content: { type: "string" } },
                },
              },
            },
          },
          400: { description: "Invalid body or no change", content: { "application/json": { schema: Error } } },
          401: Unauthorized,
          404: { description: "Document not found", content: { "application/json": { schema: Error } } },
          409: { description: "A `find` text no longer exists (document changed since the proposal)", content: { "application/json": { schema: Error } } },
        },
      },
    },
    "/api/admin/documents": {
      get: {
        tags: ["Admin: documents"],
        security: [{ adminKey: [] }],
        summary: "🔒 List all documents",
        responses: {
          200: {
            description: "Documents",
            content: {
              "application/json": {
                schema: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      id: { type: "string" },
                      source: { type: "string" },
                      title: { type: "string", nullable: true },
                      chunkCount: { type: "integer" },
                      editable: { type: "boolean", description: "false if the full text wasn't stored (re-ingest it)" },
                      updatedAt: { type: "string", format: "date-time" },
                    },
                  },
                },
              },
            },
          },
          401: Unauthorized,
        },
      },
    },
    "/api/admin/documents/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, example: "6" }],
      get: {
        tags: ["Admin: documents"],
        security: [{ adminKey: [] }],
        summary: "🔒 Get one document with its full text",
        responses: {
          200: {
            description: "Document",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    source: { type: "string" },
                    title: { type: "string", nullable: true },
                    content: { type: "string", nullable: true },
                    updatedAt: { type: "string", format: "date-time" },
                  },
                },
              },
            },
          },
          401: Unauthorized,
          404: { description: "Not found", content: { "application/json": { schema: Error } } },
        },
      },
      put: {
        tags: ["Admin: documents"],
        security: [{ adminKey: [] }],
        summary: "🔒 Replace a document's text (re-chunks and re-embeds)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["text"],
                properties: { title: { type: "string" }, text: { type: "string" } },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Saved",
            content: {
              "application/json": {
                schema: { type: "object", properties: { documentId: { type: "string" }, chunkCount: { type: "integer" } } },
              },
            },
          },
          400: { description: "Missing text", content: { "application/json": { schema: Error } } },
          401: Unauthorized,
          404: { description: "Not found", content: { "application/json": { schema: Error } } },
        },
      },
      delete: {
        tags: ["Admin: documents"],
        security: [{ adminKey: [] }],
        summary: "🔒 Delete a document and its chunks",
        responses: {
          204: { description: "Deleted" },
          401: Unauthorized,
          404: { description: "Not found", content: { "application/json": { schema: Error } } },
        },
      },
    },
    "/ask": {
      post: {
        tags: ["RAG"],
        summary: "Ask a question about the stored documents",
        description:
          "Finds the `k` most relevant chunks and has the chat model answer from them. `sources` shows which chunks were used. " +
          "Send `history` for follow-up questions; the question is then rewritten into a standalone `searchQuery` before searching.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["question"],
                properties: {
                  question: { type: "string", example: "and with oat milk?" },
                  k: { type: "integer", minimum: 1, maximum: 20, default: 5, description: "Number of chunks to retrieve" },
                  history: {
                    type: "array",
                    description:
                      "Earlier turns of this conversation, oldest first (the server keeps the last 6). " +
                      "Lets follow-ups like \"and with oat milk?\" work. Only `user` and `assistant` roles are accepted.",
                    items: {
                      type: "object",
                      required: ["role", "content"],
                      properties: { role: { type: "string", enum: ["user", "assistant"] }, content: { type: "string" } },
                    },
                    example: [
                      { role: "user", content: "How much is an iced latte?" },
                      { role: "assistant", content: "An iced latte is 330 BDT." },
                    ],
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Answer with sources",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    answer: { type: "string", example: "An iced latte with oat milk is 390 BDT." },
                    searchQuery: {
                      type: "string",
                      description: "What was actually searched: the question rewritten to stand alone when history is given",
                      example: "How much is an iced latte with oat milk?",
                    },
                    sources: { type: "array", items: Source },
                    pendingToken: {
                      type: "string",
                      format: "uuid",
                      description:
                        "Only when the documents had no answer: the question was passed to the owner. " +
                        "Use it with `POST /ask/answers` to get the owner's reply later.",
                    },
                  },
                },
              },
            },
          },
          400: { description: "Missing question", content: { "application/json": { schema: Error } } },
        },
      },
    },
    "/ask/stream": {
      post: {
        tags: ["RAG"],
        summary: "Ask a question and stream the answer word by word",
        description:
          "Same as `/ask`, but the response is **NDJSON** (one JSON object per line), sent while the model writes:\n\n" +
          "1. `{\"type\":\"sources\",\"searchQuery\":\"...\",\"sources\":[...]}`: what was searched and the retrieved chunks\n" +
          "2. `{\"type\":\"token\",\"text\":\"...\"}`: many of these, append them in order\n" +
          "3. `{\"type\":\"done\",\"answer\":\"...\"}`: the full cleaned answer (or `{\"type\":\"error\",\"error\":\"...\"}`). " +
          "When the documents have no answer, no tokens are sent and `done` has a `pendingToken` (see `POST /ask/answers`).\n\n" +
          "Swagger UI shows the whole body only after it finishes; the chat page at `/` shows it live.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["question"],
                properties: {
                  question: { type: "string", example: "and with oat milk?" },
                  k: { type: "integer", minimum: 1, maximum: 20, default: 5, description: "Number of chunks to retrieve" },
                  history: {
                    type: "array",
                    description:
                      "Earlier turns of this conversation, oldest first (the server keeps the last 6). " +
                      "Lets follow-ups like \"and with oat milk?\" work. Only `user` and `assistant` roles are accepted.",
                    items: {
                      type: "object",
                      required: ["role", "content"],
                      properties: { role: { type: "string", enum: ["user", "assistant"] }, content: { type: "string" } },
                    },
                    example: [
                      { role: "user", content: "How much is an iced latte?" },
                      { role: "assistant", content: "An iced latte is 330 BDT." },
                    ],
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Stream of NDJSON events",
            content: {
              "application/x-ndjson": {
                example:
                  '{"type":"sources","searchQuery":"How much is an iced latte with oat milk?","sources":[{"source":"data/shop/menu.md","title":"Menu","chunkIndex":0,"score":0.71}]}\n' +
                  '{"type":"token","text":"An"}\n{"type":"token","text":" iced"}\n' +
                  '{"type":"done","answer":"An iced latte with oat milk is 390 BDT."}\n',
              },
            },
          },
          400: { description: "Missing question", content: { "application/json": { schema: Error } } },
        },
      },
    },
    "/ask/answers": {
      post: {
        tags: ["RAG"],
        summary: "Get the owner's answers to questions the assistant passed on",
        description:
          "Send the `pendingToken`s you got from `/ask` or `/ask/stream`. Returns the ones the owner has answered; " +
          "`closed` lists the ones the owner dismissed. Tokens still waiting are left out.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["tokens"],
                properties: {
                  tokens: { type: "array", maxItems: 50, items: { type: "string", format: "uuid" } },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Answered and dismissed questions",
            content: {
              "application/json": {
                example: {
                  answers: [{ token: "2ba55a37-4609-4788-9442-c5c694f469b2", question: "Do you do catering for weddings?", answer: "Yes! ..." }],
                  closed: [],
                },
              },
            },
          },
          400: { description: "Invalid tokens", content: { "application/json": { schema: Error } } },
        },
      },
    },
    "/api/admin/questions": {
      get: {
        tags: ["Admin: customer questions"],
        security: [{ adminKey: [] }],
        summary: "🔒 List customer questions the assistant couldn't answer",
        parameters: [
          {
            name: "status",
            in: "query",
            schema: { type: "string", enum: ["open", "answered", "dismissed"], default: "open" },
          },
        ],
        responses: {
          200: {
            description: "`openCount` = questions waiting; `questions` = up to 200, most asked first",
            content: {
              "application/json": {
                example: {
                  openCount: 1,
                  questions: [
                    {
                      id: "1",
                      question: "Do you do catering for weddings?",
                      originalQuestion: "Do you do catering for weddings?",
                      askCount: 2,
                      status: "open",
                      answer: null,
                      documentId: null,
                      createdAt: "2026-12-06T10:00:00Z",
                      lastAskedAt: "2026-12-06T10:05:00Z",
                      answeredAt: null,
                    },
                  ],
                },
              },
            },
          },
          400: { description: "Bad status", content: { "application/json": { schema: Error } } },
          401: Unauthorized,
        },
      },
    },
    "/api/admin/questions/{id}/answer": {
      post: {
        tags: ["Admin: customer questions"],
        security: [{ adminKey: [] }],
        summary: "🔒 Answer a question (adds it to the knowledge base)",
        description:
          "Saves the question + answer as a document with source `owner-answers/<id>`, so the assistant answers it " +
          "for every customer from now on. The customer who asked gets it via `POST /ask/answers`.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["answer"],
                properties: { answer: { type: "string", example: "Yes, we cater weddings for 30 to 150 guests." } },
              },
            },
          },
        },
        responses: {
          200: { description: "Saved", content: { "application/json": { example: { id: "1", documentId: "16", chunkCount: 1 } } } },
          400: { description: "Missing answer", content: { "application/json": { schema: Error } } },
          401: Unauthorized,
          404: { description: "Not found", content: { "application/json": { schema: Error } } },
          409: { description: "Already answered or dismissed", content: { "application/json": { schema: Error } } },
        },
      },
    },
    "/api/admin/questions/{id}/dismiss": {
      post: {
        tags: ["Admin: customer questions"],
        security: [{ adminKey: [] }],
        summary: "🔒 Dismiss a question (spam or off-topic)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          204: { description: "Dismissed" },
          401: Unauthorized,
          404: { description: "No open question with this id", content: { "application/json": { schema: Error } } },
        },
      },
    },
    "/health": {
      get: {
        tags: ["System"],
        summary: "Check the API and database are up",
        responses: {
          200: { description: "OK", content: { "application/json": { example: { ok: true } } } },
          500: { description: "Database unreachable" },
        },
      },
    },
  },
};
