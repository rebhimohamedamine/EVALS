<<<<<<< HEAD
import { createApp } from './server';
=======
import { createApp } from "./server";
import { getLogger } from "./lib/logger";
>>>>>>> origin/standalone-evals

const port = Number(process.env["PORT"] ?? 4097);
const app = createApp();

<<<<<<< HEAD
console.info(`[ai-agent-eval] Starting AI Agent Evaluation microservice on port ${port}`);
=======
const logger = await getLogger();
logger.info(
  { port },
  "[ai-agent-eval] Starting AI Agent Evaluation microservice",
);
>>>>>>> origin/standalone-evals

export default {
  port,
  idleTimeout: Number(process.env["IDLE_TIMEOUT_SECONDS"] ?? 30),
  fetch: app.fetch,
};
