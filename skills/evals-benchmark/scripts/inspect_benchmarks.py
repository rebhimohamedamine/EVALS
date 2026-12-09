"""Read-only overview of benchmark support: catalog, local data, imported datasets, benchmark runs.
Never imports or downloads anything.

    EVAL_API_KEY=... EVAL_PROJECT_ID=... [EVAL_BASE_URL=http://localhost:4097] \
        python skills/evals-benchmark/scripts/inspect_benchmarks.py [--data-dir apps/ai-agent-eval/data]

--data-dir : the backend's DATA_DIR (default: apps/ai-agent-eval/data relative to the repo root, if it exists).
"""
import argparse
import json
import os
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path

BASE = os.environ.get("EVAL_BASE_URL", "http://localhost:4097").rstrip("/")
KEY = os.environ.get("EVAL_API_KEY", "").strip()
PROJECT = os.environ.get("EVAL_PROJECT_ID", "").strip()
if not KEY:
    sys.exit("Set EVAL_API_KEY (EVAL_PROJECT_ID and EVAL_BASE_URL optional).")


def get(path):
    req = urllib.request.Request(BASE + path, headers={"Authorization": f"Bearer {KEY}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.load(res)
    except urllib.error.HTTPError as err:
        return {"_error": f"HTTP {err.code}: {err.read().decode()[:160]}"}


def dir_size(path):
    total = 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return total


def human(n):
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unit == "TB":
            return f"{n:.1f} {unit}"
        n /= 1024


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir")
    args = ap.parse_args()

    print("== benchmark catalog (POST /datasource/benchmark/<id> imports it)")
    cat = get("/datasource/benchmark")
    if "_error" in cat:
        sys.exit(cat["_error"])
    for b in cat["benchmarks"]:
        splits = b.get("splits") or b.get("datasets") or []
        print(f"  {b['id']:<13} {b['name']:<18} source {b.get('dataset')}  default {b.get('defaultSplit') or b.get('defaultDataset')}  options {splits}")

    repo_root = Path(__file__).resolve().parents[3]
    data_dir = Path(args.data_dir) if args.data_dir else repo_root / "apps" / "ai-agent-eval" / "data"
    bench_dir = data_dir / "benchmark"
    print(f"\n== local benchmark data under {bench_dir}")
    if bench_dir.is_dir():
        for child in sorted(bench_dir.iterdir()):
            if child.is_dir():
                print(f"  {child.name:<14} {human(dir_size(child))}")
    else:
        print("  (none found; pass --data-dir if the backend uses DATA_DIR elsewhere)")
    free = shutil.disk_usage(data_dir if data_dir.exists() else repo_root)
    print(f"  disk: {human(free.free)} free of {human(free.total)} ({100 * free.used / free.total:.0f}% used)")

    print("\n== imported benchmark datasets (accessible to this key)")
    datasets = [d for d in get("/evaluation/datasets").get("datasets", []) if d.get("sourceType") == "benchmark"]
    if not datasets:
        print("  none visible (datasets in projects this key cannot access are not listed)")
    for d in datasets:
        print(f"  {d['projectId']}  {d['name']}  examples {d.get('exampleCount')}")

    print("\n== benchmark runs")
    if not PROJECT:
        print("  set EVAL_PROJECT_ID (the endpoint requires projectId)")
    else:
        runs = get(f"/evaluation/benchmarks/runs?projectId={PROJECT}")
        if "_error" in runs:
            print("  " + runs["_error"])
        else:
            for r in runs["runs"][:10]:
                meta = r.get("benchmarkMeta") or {}
                print(f"  {r['id']}  {meta.get('benchmarkId')}  {r['datasetName']}  {r['agentVersion']}  {r['status']}")
            if not runs["runs"]:
                print("  none")


main()
