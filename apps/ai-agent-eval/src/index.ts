import { createApp } from './server';

const port = Number(process.env['PORT'] ?? 4097);
const app = createApp();

console.info(`[ai-agent-eval] Starting AI Agent Evaluation microservice on port ${port}`);

export default {
  port,
  fetch: app.fetch,
};
