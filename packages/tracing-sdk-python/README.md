# evals Python SDK

Small stdlib-only Python client for evals tracing and evaluation APIs.

```python
from evals.tracing import EvalsTracingClient

client = EvalsTracingClient(
    base_url="http://localhost:4097",
    api_key="dev-key",
    project_id="project-id",
)

trace = client.start_trace(
    input="who is likely to qualify top 3?",
    agent_version="relml-agent",
    model_name="claude",
)

trace.add_tool_step(
    name="tool.run_sql",
    input={"query": "SELECT COUNT(*) FROM races"},
    output={"rows": [{"count_star()": 820}]},
)
trace.complete(output="The current data only reaches 2009-11-01.")
client.shutdown()
```

`from qwery_eval...` still works (deprecated shim). Prefer `evals`.

Environment: `EVAL_API_KEY` (required), `EVAL_PROJECT_ID`, `EVAL_BASE_URL`
(default `http://localhost:4097`; `http://localhost:3080` behind the Docker
nginx). `trace_config_from_env()` and `setup_evals_otel()` read exactly these;
`trace_config_from_env()` returns `None` when `EVAL_API_KEY` is unset. Call
`client.flush()` / `shutdown()` before a short-lived process exits.
Install extras: `evals[openai]`, `evals[langchain]`, `evals[agents]`.

## Framework adapters

Short patterns for OpenAI / LangChain / LangGraph / Agents (and OTEL-only
stacks): [docs/framework-adapters.md](../../docs/framework-adapters.md).

### LangChain / LangGraph chatbot turn

```python
import os
from evals.tracing import TracingSdk, TracingSdkConfig, EvalsCallbackHandler

sdk = TracingSdk(TracingSdkConfig(
    base_url="http://localhost:4097",
    api_key=os.environ["EVAL_API_KEY"],
    project_id="acme-support",
))

session = sdk.start_trace(
    user_text,
    conversation_id=conversation_id,
    agent_version="support-bot@1.4.0",
    model_name="gpt-4o-mini",
)
handler = EvalsCallbackHandler(session=session)

out = app.invoke(
    {"messages": [("user", user_text)]},
    config={"callbacks": [handler]},
)
session.complete(output=out["messages"][-1].content)
sdk.flush()
```

Resulting trace (if the agent used tools):

```text
steps: llm_call → tool_call(s) → llm_call
```

## Instrumenting a Python Agent

The SDK is intentionally generic. A Python agent can start one trace per user
request, add steps as the agent reasons or calls tools, then complete or fail
the trace.

```python
from datetime import datetime, timezone
from evals.tracing import EvalsTracingClient, traced_llm, traced_tool

client = EvalsTracingClient(
    base_url="http://localhost:4097",
    api_key="dev-key",
    project_id="project-id",
)

def answer_question(question: str) -> str:
    trace = client.start_trace(
        input=question,
        agent_version="my-python-agent",
        model_name="claude",
        metadata={"runtime": "python"},
    )
    try:
        search = traced_tool(run_sql, trace, name="tool.run_sql")
        rows = search("SELECT COUNT(*) FROM races")
        answer = "There are 820 races."
        trace.complete(output=answer)
        return answer
    except Exception as exc:
        trace.fail(str(exc))
        raise
```

## Running Evaluations

```python
from evals.eval import eval_suite

def agent(question: str) -> str:
    return "4"

result = eval_suite("Math smoke test", {
    "base_url": "http://localhost:4097",
    "dataset_name": "math-smoke",
    "metrics": {"overall": ["string_similarity"]},
    "cases": [
        {
            "id": "two-plus-two",
            "input": "What is 2+2?",
            "groundTruth": "4",
            "agent": agent,
        },
    ],
})

print(result["summary"])
```

## OTEL

```python
import os
from evals.tracing import setup_evals_otel
setup_evals_otel(base_url="http://localhost:4097", api_key=os.environ["EVAL_API_KEY"], project_id="demo")
```
