// Express app entry point
import path from "node:path";
import express from "express";
import swaggerUi from "swagger-ui-express";
import { pool } from "./db/pool.js";
import { openapi } from "./openapi.js";
import { adminRouter } from "./routes/admin.js";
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
app.use(adminRouter);

// Express 5 forwards errors from async handlers here automatically
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

const port = Number(process.env.PORT) || 4100;
const server = app.listen(port, () => {
  console.log(`Chat:        http://localhost:${port}`);
  console.log(`Admin:       http://localhost:${port}/admin/`);
  console.log(`Swagger UI:  http://localhost:${port}/docs`);
  if (!process.env.ADMIN_KEY) console.warn("ADMIN_KEY is not set: admin endpoints are disabled");
});

// Close HTTP server and DB pool cleanly on Ctrl+C / docker stop
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  });
}
