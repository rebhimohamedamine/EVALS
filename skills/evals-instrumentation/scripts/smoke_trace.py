"""Smoke-test Evals tracing through the Python SDK and read the traces back.

Creates two small traces tagged ``smoke-<timestamp>`` in EVAL_PROJECT_ID:
one completed (retrieval + tool + llm step with tokens) and one failed.

    EVAL_API_KEY=... EVAL_PROJECT_ID=... [EVAL_BASE_URL=http://localhost:4097] \
        python skills/evals-instrumentation/scripts/smoke_trace.py

Exits non-zero if anything is missing, so it can gate a verification step.
"""
import json
import sys
import time
import urllib.request
from pathlib import Path

try:
    import evals  # noqa: F401
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages" / "tracing-sdk-python" / "src"))

from evals.tracing import (  # noqa: E402
    TracingSdk,
    TracingSdkConfig,
    trace_config_from_env,
    traced_llm,
    traced_retriever,
    traced_tool,
)

env_cfg = trace_config_from_env()
if env_cfg is None or not env_cfg.project_id:
    sys.exit("Set EVAL_API_KEY and EVAL_PROJECT_ID (EVAL_BASE_URL optional).")

# fail_silently=False so a rejected step raises instead of vanishing
cfg = TracingSdkConfig(
    base_url=env_cfg.base_url,
    api_key=env_cfg.api_key,
    project_id=env_cfg.project_id,
    fail_silently=False,
)
sdk = TracingSdk(cfg)
tag = f"smoke-{int(time.time())}"

ok = sdk.start_trace("what is 2+2?", agent_version=tag, model_name="fake-model", metadata={"smoke": tag})
traced_retriever(lambda q: ["doc-a", "doc-b"], ok, name="vector_db")("2+2")
traced_tool(lambda a, b: a + b, ok, name="calc")(2, 2)
traced_llm(
    lambda p: {"text": "4", "u": (5, 1)},
    ok,
    name="fake-model",
    extract_output=lambda r: r["text"],
    extract_token_usage=lambda r: {
        "promptTokens": r["u"][0],
        "completionTokens": r["u"][1],
        "totalTokens": sum(r["u"]),
    },
)("2+2?")
ok.complete(output="4")

bad = sdk.start_trace("boom", agent_version=tag, model_name="fake-model")
try:
    traced_tool(lambda: 1 / 0, bad, name="explode")()
except ZeroDivisionError:
    bad.fail("ZeroDivisionError")

sdk.flush()
sdk.shutdown()


def get(path):
    req = urllib.request.Request(
        cfg.base_url.rstrip("/") + path, headers={"Authorization": f"Bearer {cfg.api_key}"}
    )
    with urllib.request.urlopen(req, timeout=10) as res:
        return json.load(res)


failures = []
good = get(f"/traces/{ok.id}")
names = [(s["type"], s["name"]) for s in good["steps"]]
print("completed trace:", good["status"], "tokens:", good["totalTokenUsage"]["totalTokens"], names)
if good["status"] != "completed":
    failures.append("completed trace is not completed")
if names != [("retrieval", "vector_db"), ("tool_call", "calc"), ("llm_call", "fake-model")]:
    failures.append(f"unexpected steps {names}")
if good["totalTokenUsage"]["totalTokens"] != 6:
    failures.append("token usage not recorded (expected 6)")

failed = get(f"/traces/{bad.id}")
print("failed trace:", failed["status"], [(s["name"], s["error"]) for s in failed["steps"]])
if failed["status"] != "failed" or not failed["steps"] or not failed["steps"][0]["error"]:
    failures.append("failed trace missing status/error step")

if failures:
    sys.exit("SMOKE FAILED: " + "; ".join(failures))
print("SMOKE OK", tag)
