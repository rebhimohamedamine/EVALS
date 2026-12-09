"""Smoke-test scoring: eval_suite (pass / fail / agent error / custom metric), run readback,
and the stateless compute-observability-metrics endpoint.

    EVAL_API_KEY=... EVAL_PROJECT_ID=... [EVAL_BASE_URL=http://localhost:4097] \
        python skills/evals-evaluator/scripts/smoke_eval.py

Creates one dataset + one run named `eval-smoke-<timestamp>` (integrator keys cannot delete
them). Uses only deterministic metrics, so no LLM judge integration is needed.
Exits non-zero on any mismatch.
"""
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

try:
    import evals  # noqa: F401
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages" / "tracing-sdk-python" / "src"))

from evals.eval import eval_suite  # noqa: E402

KEY = os.environ.get("EVAL_API_KEY", "").strip()
PROJECT = os.environ.get("EVAL_PROJECT_ID", "").strip()
BASE = os.environ.get("EVAL_BASE_URL", "http://localhost:4097").rstrip("/")
if not KEY or not PROJECT:
    sys.exit("Set EVAL_API_KEY and EVAL_PROJECT_ID (EVAL_BASE_URL optional).")


def api(method, path, body=None):
    req = urllib.request.Request(
        BASE + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.load(res)


def explode(_question):
    raise RuntimeError("agent exploded")


tag = f"eval-smoke-{int(time.time())}"
result = eval_suite(tag, {
    "base_url": BASE,
    "project_id": PROJECT,
    "dataset_name": tag,
    "agent_version": "smoke-1",
    "metrics": {"overall": ["exact_match", "contains_match"]},
    "cases": [
        {"id": "ok", "input": "What is 2+2?", "groundTruth": "4", "agent": lambda q: "4",
         "customMetrics": [{"name": "is_four", "fn": lambda out, gt: 1 if out.strip() == "4" else 0}]},
        {"id": "bad", "input": "Capital of France?", "groundTruth": "Paris", "agent": lambda q: "Lyon"},
        {"id": "boom", "input": "throws", "groundTruth": "x", "agent": explode},
    ],
}) or {}

failures = []
summary = result.get("summary") or {}
print("summary:", summary)
if (summary.get("total"), summary.get("passed"), summary.get("failed")) != (3, 1, 2):
    failures.append(f"expected total/passed/failed = 3/1/2, got {summary}")

run_id = result.get("runId") or result.get("run_id")
if not run_id:
    failures.append("no runId returned")
else:
    run = api("GET", f"/evaluation/runs/{run_id}")
    rows = api("GET", f"/evaluation/runs/{run_id}/results")["results"]
    print("run status:", run["status"], "| stored results:", len(rows))
    if run["status"] != "completed":
        failures.append(f"run status {run['status']} (note: completed even when cases fail)")
    by_case = {r["metadata"].get("caseId"): r for r in rows}
    ok = by_case.get("ok")
    if not ok or not all(m["passed"] for m in ok["metrics"]) or "is_four" not in [m["metric"] for m in ok["metrics"]]:
        failures.append("case 'ok' should pass every metric incl. the custom one")
    if by_case.get("bad") and any(m["passed"] for m in by_case["bad"]["metrics"]):
        failures.append("case 'bad' should fail every metric")

obs = api("POST", "/evaluation/compute-observability-metrics", {
    "projectId": PROJECT, "level": "trace",
    "metrics": ["exact_match", "time_to_final_answer_ms"],
    "items": [{"id": "t1", "goldenOutput": "4", "agentOutput": "4", "trace": {"totalLatencyMs": 1200}}],
})
metrics = {m["metric"]: m for m in obs["results"][0]["metrics"]}
print("observability:", {k: (v.get("score"), v.get("value")) for k, v in metrics.items()})
if metrics.get("exact_match", {}).get("score") != 1 or metrics.get("time_to_final_answer_ms", {}).get("value") != 1200:
    failures.append("compute-observability-metrics returned unexpected scores")

if failures:
    sys.exit("EVAL SMOKE FAILED: " + "; ".join(failures))
print("EVAL SMOKE OK", tag)
