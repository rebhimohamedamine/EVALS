# REST API Integration

Use when the app cannot use the TypeScript or Python SDK (any other language).

Base URL: `http://localhost:4097` (backend) or `http://localhost:3080` (Docker nginx).

Every request:

```http
Authorization: Bearer <EVAL_API_KEY>       # x-api-key header also accepted
Content-Type: application/json
```

Errors: `401` bad/missing key, `403` key cannot access the project, `400` body failed validation (response names the field), `404` unknown trace, `422` domain rule (adding a step to, or completing/failing, a trace that is no longer `running`).

## Create trace — `POST /traces` → `201`

```json
{
  "projectId": "my-project",
  "agentVersion": "dev",
  "modelName": "gpt-4o",
  "input": "user input",
  "conversationId": "optional, groups turns of one chat",
  "origin": "application",
  "metadata": { "route": "/chat" }
}
```

Required: `projectId`, `agentVersion`, `modelName` (non-empty), `input`. `origin` is optional: `application | evaluation | simulation | playground`. The response body has the trace `id`.

## Add step — `POST /traces/:id/steps`

```json
{
  "type": "llm_call",
  "name": "gpt-4o",
  "input": "prompt or structured input",
  "output": "model output",
  "error": null,
  "latencyMs": 1234,
  "tokenUsage": { "promptTokens": 100, "completionTokens": 20, "totalTokens": 120 },
  "metadata": {},
  "startedAt": "2026-05-25T12:00:00.000Z",
  "endedAt": "2026-05-25T12:00:01.234Z"
}
```

Required: `type`, `name`, `latencyMs` (non-negative integer), `startedAt`, `endedAt`. `tokenUsage` values must be **numbers** (integers >= 0), or omit/`null`.

`type` is one of `llm_call | tool_call | retrieval | reasoning | custom`.

Optional: `id` (your own step id) and `parentId` (nesting; use the parent's `id`), and `artifacts`: `[{ "name", "type": "table|chart|image|sql|text", "mimeType", "data", "encoding": "utf8|base64" }]`.

Post steps sequentially (in order) for one trace; each request appends to the stored trace.

## Complete / fail — exactly one of

```http
POST /traces/:id/complete   { "output": "final answer", "metadata": {} }
POST /traces/:id/fail       { "error": "message", "metadata": {} }
```

After either, the trace is immutable (`422` on further writes).

## Read

```http
GET /traces/:id
GET /traces?projectId=my-project&limit=10&offset=0&status=completed&conversationId=...
```

`limit` is 1–200. Use `GET /traces/:id` to inspect steps: the list view is a summary and may show placeholder `custom` steps named `step`.

## Other ingest paths

- OpenTelemetry spans: `POST /v1/traces` (see `otlp.md`).
- Production interaction events for online judging: `POST /interactions/ingest-interactions` with `{ "events": [...] }`.
