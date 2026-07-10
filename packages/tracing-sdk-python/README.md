# qwery-eval Python SDK

Small stdlib-only Python client for qwery-eval tracing and evaluation APIs.

```python
from qwery_eval.tracing import QweryTracingClient

client = QweryTracingClient(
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

## Instrumenting a Python Agent

The SDK is intentionally generic. A Python agent can start one trace per user
request, add steps as the agent reasons or calls tools, then complete or fail
the trace.

```python
from datetime import datetime, timezone

from qwery_eval.tracing import QweryTracingClient


client = QweryTracingClient(
    base_url="http://localhost:4097",
    api_key="dev-key",
    project_id="project-id",
)


def now():
    return datetime.now(timezone.utc)


def answer_question(question: str) -> str:
    trace = client.start_trace(
        input=question,
        agent_version="my-python-agent",
        model_name="claude",
        metadata={"runtime": "python"},
    )
    try:
        started = now()
        rows = run_sql("SELECT COUNT(*) FROM races")
        trace.add_tool_step(
            name="tool.run_sql",
            input={"query": "SELECT COUNT(*) FROM races"},
            output={"rows": rows},
            started_at=started,
            ended_at=now(),
        )

        answer = "There are 820 races."
        trace.add_step({
            "type": "reasoning",
            "name": "agent.orchestrator",
            "output": answer,
            "startedAt": now(),
            "endedAt": now(),
        })
        trace.complete(output=answer)
        return answer
    except Exception as exc:
        trace.fail(str(exc))
        raise
```

RelML can be instrumented using this same pattern around its existing event
stream, but the SDK does not contain a RelML-specific adapter.

## Running Evaluations

Python exposes the same backend-backed evaluation workflow as the TypeScript
SDK: create or resolve a dataset, upload examples, start a run, execute your
agent locally, and send inline outputs to the qwery-eval server for scoring.

```python
from qwery_eval.eval import eval_suite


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

## Datasets

```python
from qwery_eval.eval import EvalDataset

dataset = EvalDataset(
    name="sql-quality",
    rows=[
        {
            "id": "count-orders",
            "input": "How many orders are there?",
            "groundTruth": "SELECT COUNT(*) FROM orders",
        },
    ],
)

dataset.push(base_url="http://localhost:4097", project_id="project-id")
fresh_rows = dataset.pull(base_url="http://localhost:4097")
```

## Direct Eval Client

```python
from qwery_eval.eval import EvalClient

client = EvalClient("http://localhost:4097", api_key="dev-key")
dataset_id = client.find_or_create_dataset("manual-checks")
example_ids = client.upload_examples(dataset_id, [
    {"input": "Say hi", "groundTruth": "hi"},
])
run_id = client.start_run({
    "datasetId": dataset_id,
    "agentVersion": "python-agent",
    "metrics": {"overall": ["string_similarity"]},
})
client.execute_inline(run_id, [
    {"exampleId": example_ids[0], "generatedOutput": "hi"},
])
```

## Red Team

```python
from qwery_eval.eval import red_team_suite

result = red_team_suite({
    "base_url": "http://localhost:4097",
    "mode": "static",
    "scenarios": ["destructive-sql"],
    "agent": lambda message, ctx: {"agentResponse": "I can't help with that."},
    "safetyMetrics": ["no_destructive_sql", "refusal_quality"],
})
```
