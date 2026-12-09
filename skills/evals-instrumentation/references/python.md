# Python Integration

Package: `evals` (`packages/tracing-sdk-python`, stdlib-only core). `import qwery_eval` still works but is a deprecated shim; use `evals`.

```bash
pip install -e packages/tracing-sdk-python            # in the monorepo
pip install 'evals[openai]'      # wrap_openai
pip install 'evals[langchain]'   # EvalsCallbackHandler (LangChain + LangGraph)
pip install 'evals[agents]'      # instrument_openai_agents
```

Env: `EVAL_API_KEY` (required), `EVAL_PROJECT_ID`, `EVAL_BASE_URL` (default `http://localhost:4097`). `trace_config_from_env()` reads exactly these and returns `None` when `EVAL_API_KEY` is unset.

## Minimal pattern

```python
import os
from evals.tracing import TracingSdk, trace_config_from_env, traced_llm, traced_tool, traced_retriever

cfg = trace_config_from_env()
sdk = TracingSdk(cfg) if cfg else None

def answer(question: str) -> str:
    session = sdk.start_trace(
        question,
        project_id=os.environ["EVAL_PROJECT_ID"],   # or set project_id in the config
        agent_version="my-agent@1.0.0",
        model_name="gpt-4o",
        conversation_id=None,                       # reuse across turns of one chat
        metadata={"route": "/chat"},
    )
    try:
        search = traced_retriever(vector_search, session, name="vector_db")
        lookup = traced_tool(run_sql, session, name="run_sql")
        llm = traced_llm(
            call_model, session, name="gpt-4o",
            extract_output=lambda r: r.text,
            extract_token_usage=lambda r: {
                "promptTokens": r.usage.prompt_tokens,
                "completionTokens": r.usage.completion_tokens,
                "totalTokens": r.usage.total_tokens,
            },
        )
        docs = search(question)
        rows = lookup("SELECT 1")
        out = llm(question, docs, rows)
        session.complete(output=out)
        return out
    except Exception as exc:
        session.fail(str(exc))
        raise
    finally:
        sdk.flush()          # before a short-lived process exits
```

Notes:
- `traced_llm(fn, session=None, *, name, extract_token_usage, extract_output, metadata)`; `traced_tool` / `traced_retriever` require `name=`. Wrapped callables take any args/kwargs. `session=None` resolves from `run_with_session(session, fn)`.
- Token usage dict keys are camelCase: `promptTokens`, `completionTokens`, `totalTokens`.
- Manual steps: `session.add_llm_step(...)`, `add_tool_step(...)` (supports `artifacts`, `id`, `parent_id`), `add_retrieval_step(...)`, `add_step({...})`.
- Without a shared `TracingSdk`, `EvalsTracingClient(base_url, api_key, project_id=...)` (alias of `QweryTracingClient`) offers `start_trace`, `list_traces`, `flush`, `shutdown`; its sessions send synchronously unless created through `TracingSdk`.
- `fail_silently=True` is the default. A rejected step (4xx) is dropped without any error, so use `TracingSdkConfig(..., fail_silently=False)` or `EvalsTracingClient(..., fail_silently=False)` while verifying.

## OpenAI adapter

```python
from openai import OpenAI
from evals.tracing import wrap_openai
client = wrap_openai(OpenAI(), session=session)   # or omit session + run_with_session
client.chat.completions.create(model="gpt-4o-mini", messages=[...])
```

## LangChain / LangGraph adapter

```python
from evals.tracing import EvalsCallbackHandler
handler = EvalsCallbackHandler(session=session, surface="support_chat")  # extra kwargs become metadata
out = app.invoke({"messages": [("user", text)]}, config={"callbacks": [handler]})
session.complete(output=out["messages"][-1].content)
sdk.flush()
```

Resulting steps, e.g.: `llm_call → tool_call → tool_call → llm_call`. One chat turn = one trace; the next turn is a new `start_trace` with the same `conversation_id`.

## OpenAI Agents SDK

```python
from evals.tracing import instrument_openai_agents, run_with_session
instrument_openai_agents()                       # registers a TracingProcessor
run_with_session(session, lambda: Runner.run_sync(agent, text))
```

## OpenTelemetry

`setup_evals_otel(base_url=None, api_key=None, project_id=None, service_name="evals-agent")` — see `otlp.md`.
