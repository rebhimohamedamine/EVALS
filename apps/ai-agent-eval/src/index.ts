import { createApp } from "./server";
import { getLogger } from "./lib/logger";

const port = Number(process.env["PORT"] ?? 4097);
const app = createApp();

const logger = await getLogger();
logger.info(
  { port },
  "[ai-agent-eval] Starting AI Agent Evaluation microservice",
);

const BENCHMARK_IMPORT_IDLE_TIMEOUT_SECONDS = 255;

export default {
  port,
  // Bun caps idleTimeout at 255s; bird imports stream NDJSON heartbeats to stay alive.
  idleTimeout: BENCHMARK_IMPORT_IDLE_TIMEOUT_SECONDS,
  fetch: app.fetch,
};
