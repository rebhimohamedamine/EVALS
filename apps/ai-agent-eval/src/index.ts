import { createApp } from "./server";
import { getLogger } from "./lib/logger";

const port = Number(process.env["PORT"] ?? 4097);
const app = createApp();

const logger = await getLogger();
logger.info(
  { port },
  "[ai-agent-eval] Starting AI Agent Evaluation microservice",
);

export default {
  port,
  idleTimeout: Number(process.env["IDLE_TIMEOUT_SECONDS"] ?? 30),
  fetch: app.fetch,
};
