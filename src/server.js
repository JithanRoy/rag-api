// Express app entry point
import path from "node:path";
import express from "express";
import swaggerUi from "swagger-ui-express";
import { pool } from "./db/pool.js";
import { openapi } from "./openapi.js";
import { askRouter } from "./routes/ask.js";
import { ingestRouter } from "./routes/ingest.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", async (_req, res) => {
  await pool.query("SELECT 1"); // fails (-> 500) if the database is down
  res.json({ ok: true });
});

// Chat page: public/index.html is served at http://localhost:<PORT>/
app.use(express.static(path.join(import.meta.dirname, "../public")));

// Swagger UI: open http://localhost:<PORT>/docs in the browser
app.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi));

app.use(ingestRouter);
app.use(askRouter);

// Express 5 forwards errors from async handlers here automatically
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => {
  console.log(`Chat:        http://localhost:${port}`);
  console.log(`Swagger UI:  http://localhost:${port}/docs`);
});

// Close HTTP server and DB pool cleanly on Ctrl+C / docker stop
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  });
}
