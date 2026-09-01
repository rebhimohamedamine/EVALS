# Framework adapters (Phase 2)

First-party adapters write **evals REST steps** (`llm_call` / `tool_call`) onto a
`TraceSession`. Frameworks with solid OTEL exporters stay **OTEL-only** — point
them at `/v1/traces` via `@evals/tracing-sdk/otel` / `setup_evals_otel`.

## First-party (explicit wrap / callback)

| Runtime | Adapter | Install peer | API |
|---------|---------|--------------|-----|
| TypeScript | OpenAI | `openai` | `import { wrapOpenAI } from "@evals/tracing-sdk/openai"` |
| TypeScript | LangChain / LangGraph | `@langchain/core` (optional types only) | `import { EvalsCallbackHandler } from "@evals/tracing-sdk/langchain"` |
| Python | OpenAI | `pip install 'evals[openai]'` | `from evals.tracing import wrap_openai` |
| Python | LangChain / LangGraph | `pip install 'evals[langchain]'` | `from evals.tracing import EvalsCallbackHandler` |
| Python | OpenAI Agents | `pip install 'evals[agents]'` | `from evals.tracing import instrument_openai_agents` |

LangGraph uses the **same** LangChain callback handler — no separate package.

### TypeScript OpenAI

```ts
import OpenAI from "openai";
import { TracingSdk, runWithSession } from "@evals/tracing-sdk";
import { wrapOpenAI } from "@evals/tracing-sdk/openai";

const sdk = new TracingSdk({ baseUrl, apiKey });
const session = await sdk.startTrace({ projectId, agentVersion: "1", modelName: "gpt-4o-mini", input: "hi" });
const openai = wrapOpenAI(new OpenAI(), { session }); // or omit session + use runWithSession

const res = await openai.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "hi" }],
});
session.complete({ output: res.choices[0]?.message?.content });
await sdk.flush();
```

### TypeScript LangChain / LangGraph

```ts
import { EvalsCallbackHandler } from "@evals/tracing-sdk/langchain";

const handler = new EvalsCallbackHandler({ session });
const out = await app.invoke(state, { callbacks: [handler] });
session.complete({ output: out });
await sdk.flush();
```

Same handler for LangChain chains and LangGraph. LLM/tool callbacks become
`llm_call` / `tool_call` steps on that session's trace.

### Python OpenAI

```python
from openai import OpenAI
from evals.tracing import TracingSdk, wrap_openai, trace_config_from_env

cfg = trace_config_from_env()
assert cfg is not None
sdk = TracingSdk(cfg)
session = sdk.start_trace("hi", project_id="demo", agent_version="1", model_name="gpt-4o-mini")
client = wrap_openai(OpenAI(), session=session)
client.chat.completions.create(model="gpt-4o-mini", messages=[{"role": "user", "content": "hi"}])
session.complete(output="…")
sdk.flush()
```

### Python LangChain / LangGraph

One chat turn → one trace. Pass the handler on `invoke`:

```python
import os
from evals.tracing import TracingSdk, TracingSdkConfig, EvalsCallbackHandler

sdk = TracingSdk(TracingSdkConfig(
    base_url="http://localhost:4097",
    api_key=os.environ["EVAL_API_KEY"],
    project_id="acme-support",
))

def handle_turn(conversation_id: str, user_text: str) -> str:
    session = sdk.start_trace(
        user_text,
        project_id="acme-support",
        conversation_id=conversation_id,
        agent_version="support-bot@1.4.0",
        model_name="gpt-4o-mini",
    )
    handler = EvalsCallbackHandler(session=session, surface="support_chat")

    # LangChain chain or LangGraph app — same handler
    out = app.invoke(
        {"messages": [("user", user_text)]},
        config={"callbacks": [handler]},
    )
    reply = out["messages"][-1].content
    session.complete(output=reply)
    sdk.flush()
    return reply
```

If the bot calls `get_ticket` then `search_docs` then answers, the stored trace
looks like:

```text
Trace  status=completed  conversationId=conv_9f3a
input:  "We keep getting 429s. Ticket TCK-1042…"
output: "You're at 9800/10000 Pro calls today; rotate keys via Settings → API keys."

steps:
  1. llm_call   ChatOpenAI    (decides tools)
  2. tool_call  get_ticket    TCK-1042 → usage/plan
  3. tool_call  search_docs   → plan limits + key rotation
  4. llm_call   ChatOpenAI    (final reply)
```

Next user message in the same chat = **new** `start_trace` with the same
`conversation_id` (thread of traces in the UI).

### Python OpenAI Agents

```python
from evals.tracing import instrument_openai_agents, run_with_session

instrument_openai_agents(session=session)
# then Runner.run(...) — generation/tool spans become evals steps
```

## OTEL-only (no first-party monkeypatch)

Use the framework's OpenTelemetry exporter → `POST /v1/traces` with
`Authorization: Bearer …` and `x-evals-project-id`.

| Framework | Notes |
|-----------|--------|
| **Vercel AI SDK** | `@ai-sdk/openai` + OTEL experimental telemetry; or `setupEvalsOtel` + Node SDK |
| **Mastra** | Built-in OTEL; set OTLP endpoint to evals `/v1/traces` |
| **CrewAI** | Prefer OpenLLMetry / native OTEL exporters |
| **Haystack** | OpenTelemetry content tracing → OTLP HTTP |
| **LlamaIndex** | `OpenInference` / OTEL instrumentation |

Helper for Node:

```ts
import { setupEvalsOtel } from "@evals/tracing-sdk/otel";

await setupEvalsOtel({
  baseUrl: "http://localhost:4097",
  apiKey: process.env.TRACING_API_KEY!,
  projectId: "demo",
  serviceName: "my-agent",
});
```

Do **not** add first-party wrappers for the OTEL-only row — that duplicates
exporters and fights the spine from Phase 1.
