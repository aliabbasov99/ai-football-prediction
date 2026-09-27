import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import { assertProductionSafety, config } from "./config";
import { close, connect } from "./db";
import { ensureDefaultAdmin } from "./auth";
import { authRouter, botRouter } from "./routes/auth";
import { adminRouter, publicRouter } from "./routes/api";
import { pipelineRouter } from "./routes/pipeline";
import { reapStaleRuns } from "./pipeline/state";

export function createApp() {
  assertProductionSafety();

  const app = express();

  app.set("trust proxy", true);
  app.use(
    cors({
      origin: config.corsOrigin === "*" ? true : config.corsOrigin.split(","),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "2mb" }));

  app.use(async (_req, _res, next) => {
    try {
      await connect();
      next();
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", message: "API isleyir" });
  });

  app.use("/api/auth", authRouter);
  app.use("/api", publicRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/admin", pipelineRouter);
  app.use("/", botRouter);

  app.use((_req, res) => {
    res.status(404).json({ detail: "Not found" });
  });

  app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[error]", error);
    res.status(500).json({ detail: error.message || "Internal server error" });
  });

  return app;
}

async function bootstrap() {
  await connect();
  await ensureDefaultAdmin();
  await reapStaleRuns();
}

const app = createApp();

async function main() {
  await bootstrap();
  const server = app.listen(config.port, () => {
    console.log(`API isleyir: http://localhost:${config.port}`);
  });

  const shutdown = async () => {
    server.close();
    await close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

export { bootstrap, app };
export default app;
