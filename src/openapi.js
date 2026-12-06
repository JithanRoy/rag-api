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
        description: "Finds the `k` most relevant chunks and has the chat model answer from them. `sources` shows which chunks were used.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["question"],
                properties: {
                  question: { type: "string", example: "How long does an espresso shot take?" },
                  k: { type: "integer", minimum: 1, maximum: 20, default: 5, description: "Number of chunks to retrieve" },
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
                    answer: { type: "string", example: "A standard espresso shot takes 25 to 30 seconds." },
                    sources: { type: "array", items: Source },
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
          "1. `{\"type\":\"sources\",\"sources\":[...]}`: the retrieved chunks\n" +
          "2. `{\"type\":\"token\",\"text\":\"...\"}`: many of these, append them in order\n" +
          "3. `{\"type\":\"done\",\"answer\":\"...\"}`: the full cleaned answer (or `{\"type\":\"error\",\"error\":\"...\"}`)\n\n" +
          "Swagger UI shows the whole body only after it finishes; the chat page at `/` shows it live.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["question"],
                properties: {
                  question: { type: "string", example: "How much is an iced latte with oat milk?" },
                  k: { type: "integer", minimum: 1, maximum: 20, default: 5, description: "Number of chunks to retrieve" },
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
                  '{"type":"sources","sources":[{"source":"data/shop/menu.md","title":"Menu","chunkIndex":0,"score":0.71}]}\n' +
                  '{"type":"token","text":"An"}\n{"type":"token","text":" iced"}\n' +
                  '{"type":"done","answer":"An iced latte with oat milk is 390 BDT."}\n',
              },
            },
          },
          400: { description: "Missing question", content: { "application/json": { schema: Error } } },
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
