# REST API Integration

Use the REST API when the target app cannot use `@qwery/tracing-sdk`.

Default backend URL: `http://localhost:4097`

All `/traces` write/read calls require:

```http
Authorization: Bearer <TRACING_API_KEY>
Content-Type: application/json
```

## Create Trace

```http
POST /traces
```

```json
{
  "projectId": "my-agent",
  "conversationId": "optional-conversation-id",
  "agentVersion": "dev",
  "modelName": "gpt-4o",
  "input": "user input",
  "metadata": {
    "route": "/chat"
  }
}
```

The response contains the trace `id`.

## Add Step

```http
POST /traces/:id/steps
```

```json
{
  "type": "llm_call",
  "name": "gpt-4o",
  "input": "prompt or structured input",
  "output": "model output",
  "error": null,
  "latencyMs": 1234,
  "tokenUsage": {
    "promptTokens": 100,
    "completionTokens": 20,
    "totalTokens": 120
  },
  "metadata": {},
  "startedAt": "2026-05-25T12:00:00.000Z",
  "endedAt": "2026-05-25T12:00:01.234Z"
}
```

Allowed step types:

- `llm_call`
- `tool_call`
- `retrieval`
- `reasoning`
- `custom`

## Complete Trace

```http
POST /traces/:id/complete
```

```json
{
  "output": "final answer",
  "metadata": {}
}
```

## Fail Trace

```http
POST /traces/:id/fail
```

```json
{
  "error": "error message",
  "metadata": {}
}
```

## Read Traces

```http
GET /traces?projectId=my-agent&limit=10
GET /traces/:id
```

Use read calls during verification. Keep samples small with `limit`.

