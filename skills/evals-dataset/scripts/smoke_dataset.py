"""Smoke-test the dataset flow: push/pull, idempotency, versions, upsert, round trip.

    EVAL_API_KEY=... EVAL_PROJECT_ID=... [EVAL_BASE_URL=http://localhost:4097] \
        python skills/evals-dataset/scripts/smoke_dataset.py

Creates ONE dataset named `dataset-smoke-<timestamp>` in the project. Integrator keys
cannot delete datasets (admin only), so it stays; tell the user. Exits non-zero on failure.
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

from evals.eval import EvalDataset  # noqa: E402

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
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.load(res)


name = f"dataset-smoke-{int(time.time())}"
rows = [
    {"id": "g1", "input": "How many orders?", "groundTruth": "SELECT COUNT(*) FROM orders",
     "expectedTools": ["run_sql"], "helpers": {"tol": 0.1}, "metadata": {"difficulty": "easy"}},
    {"id": "g2", "input": "List users", "groundTruth": "SELECT * FROM users"},
]
failures = []

ds = EvalDataset(name=name, description="skill smoke test", rows=rows)
ds.push()
ds.push()  # must be idempotent
pulled = ds.pull()
by_id = {r["id"]: r for r in pulled}
if sorted(by_id) != ["g1", "g2"] or len(pulled) != 2:
    failures.append(f"push twice + pull should give exactly g1,g2 (got {[r['id'] for r in pulled]})")
g1 = by_id.get("g1", {})
if g1.get("expectedTools") != ["run_sql"] or g1.get("helpers") != {"tol": 0.1}:
    failures.append(f"expectedTools/helpers did not round-trip (got {g1.get('expectedTools')}, {g1.get('helpers')}); backend may predate the metadata-packing fix")
print("push x2 + pull:", len(pulled), "rows; g1 expectedTools =", g1.get("expectedTools"))

found = [d for d in api("GET", f"/evaluation/datasets?projectId={PROJECT}")["datasets"] if d["name"] == name]
if len(found) != 1:
    failures.append(f"expected exactly one dataset named {name}, found {len(found)}")
else:
    did = found[0]["id"]
    # upsert: same input, new answer -> overwritten, not duplicated
    api("POST", f"/evaluation/datasets/{did}/examples", {"examples": [{"input": "List users", "groundTruth": "CHANGED"}]})
    examples = api("GET", f"/evaluation/datasets/{did}")["examples"]
    users = [e for e in examples if e["input"] == "List users"]
    if len(examples) != 2 or [e["goldenOutput"] for e in users] != ["CHANGED"]:
        failures.append("re-uploading an input should overwrite its ground truth without duplicating")
    print("upsert:", len(examples), "examples; 'List users' ->", [e["goldenOutput"] for e in users])
    # validation
    try:
        api("POST", f"/evaluation/datasets/{did}/examples", {"examples": [{"input": "no answer"}]})
        failures.append("example without groundTruth should be rejected")
    except urllib.error.HTTPError as err:
        print("validation:", err.code)
        if err.code != 400:
            failures.append(f"missing groundTruth should be 400, got {err.code}")

if failures:
    sys.exit("DATASET SMOKE FAILED: " + "; ".join(failures))
print("DATASET SMOKE OK", name)
