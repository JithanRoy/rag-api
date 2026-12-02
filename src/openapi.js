// OpenAPI 3 spec for Swagger UI (served at /docs)

const Source = {
  type: "object",
  properties: {
    ref: { type: "integer", example: 1, description: "Matches the [n] citation in the answer" },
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

export const openapi = {
  openapi: "3.0.3",
  info: {
    title: "rag-api",
    version: "1.0.0",
    description:
      "Local RAG API. **Ingest** a document, then **ask** questions about it. " +
      "Embeddings: `nomic-embed-text`; answers: `llama3.2` (both via Ollama).",
  },
  tags: [{ name: "RAG" }, { name: "System" }],
  paths: {
    "/ingest": {
      post: {
        tags: ["RAG"],
        summary: "Add or replace a document",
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
        },
      },
    },
    "/ask": {
      post: {
        tags: ["RAG"],
        summary: "Ask a question about the stored documents",
        description: "Finds the `k` most relevant chunks and has the chat model answer from them, citing [n].",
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
                    answer: { type: "string", example: "A standard espresso shot takes 25 to 30 seconds [1]." },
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
