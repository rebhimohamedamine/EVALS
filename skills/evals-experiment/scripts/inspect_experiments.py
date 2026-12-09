"""Read-only inspection of repository experiments and their runs. Never starts a run.

    EVAL_API_KEY=... [EVAL_BASE_URL=http://localhost:4097] python skills/evals-experiment/scripts/inspect_experiments.py
        (no args)                 list registered repositories, their experiments, and recent runs
        --run <runId>             verdict, guardrails, metric deltas and per-case changes for one run
        --repo <id>               repository id (default: first registered)

Exit code 0 always for inspection; the printed VERDICT line says whether the run is conclusive.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

BASE = os.environ.get("EVAL_BASE_URL", "http://localhost:4097").rstrip("/")
KEY = os.environ.get("EVAL_API_KEY", "").strip()
if not KEY:
    sys.exit("Set EVAL_API_KEY (EVAL_BASE_URL optional).")


def get(path):
    req = urllib.request.Request(BASE + path, headers={"Authorization": f"Bearer {KEY}"})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            return json.load(res)
    except urllib.error.HTTPError as err:
        sys.exit(f"HTTP {err.code} on {path}: {err.read().decode()[:300]}")


def age_hours(iso):
    if not iso:
        return None
    then = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return (datetime.now(timezone.utc) - then).total_seconds() / 3600


def fmt(value):
    return "n/a" if value is None else (f"{value:.4g}" if isinstance(value, (int, float)) else str(value))


def summarize_run(run_id):
    run = get(f"/repositories/experiment-runs/{run_id}")["run"]
    print(f"run {run['id']}  experiment {run['experimentId']}  status {run['status']}  model {run.get('model')}")
    print(f"dataset {run['datasetName']}  primary {run['primaryMetric']['name']} ({run['primaryMetric']['direction']})")
    for v in run.get("variants", []):
        print(f"  variant {v['variantId']:<9} {v['status']:<10} ref {v.get('gitRef')} sha {(v.get('gitSha') or '')[:8]}"
              + (f"  ERROR {v['errorMessage']}" if v.get("errorMessage") else ""))
    if run.get("errorMessage"):
        print(f"run error: {run['errorMessage']}")
    hours = age_hours(run.get("createdAt"))
    if run["status"] in ("queued", "running") and hours is not None and hours > 3:
        print(f"WARNING: still '{run['status']}' after {hours:.0f}h; the backend process that executes runs "
              "in-memory probably restarted, so this run is likely orphaned and will never finish.")
    comp = run.get("comparison")
    if not comp:
        print("no comparison yet")
        return
    print(f"\nVERDICT valid={comp['valid']} winner={comp['winner']}")
    print(f"conclusion: {comp['conclusion']}")
    s = comp.get("summary") or {}
    print(f"cases: improved {s.get('improved')}, regressed {s.get('regressed')}, unchanged {s.get('unchanged')}, missing {s.get('missing')}")
    print("\nmetric            baseline      candidate     delta")
    for m in comp.get("metrics", []):
        print(f"  {m['metric']:<16} {fmt(m['baseline']):<13} {fmt(m['candidate']):<13} {fmt(m['delta'])}"
              + (f" ({m['deltaPct']}%)" if m.get("deltaPct") is not None else ""))
    print("\nguardrails")
    for g in run.get("guardrailResults") or comp.get("guardrails") or []:
        status = "PASS" if g["passed"] else "FAIL"
        why = f"  [{g['reason']}]" if g.get("reason") else ""
        print(f"  {status} {g['metric']:<16} baseline {fmt(g.get('baselineValue'))} candidate {fmt(g.get('candidateValue'))} delta {fmt(g.get('delta'))} limit {fmt(g.get('threshold'))}{why}")
    changed = [c for c in run.get("caseComparisons") or [] if c["status"] in ("regressed", "improved")]
    if changed:
        print("\nchanged cases")
        for c in changed[:15]:
            base, cand = c.get("baseline") or {}, c.get("candidate") or {}
            print(f"  {c['status']:<9} {c['caseId'][:8]}  {fmt(base.get('score'))} -> {fmt(cand.get('score'))}  {(base.get('input') or '')[:60]}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run")
    ap.add_argument("--repo")
    args = ap.parse_args()
    if args.run:
        summarize_run(args.run)
        return
    repos = get("/repositories")["repositories"]
    if not repos:
        print("No experiment repository registered. Set QWERY_CORE_REPO_PATH or EVALS_AGENT_REPO_PATH on the backend "
              "(or place `qwery-core` next to it) and restart the backend.")
        return
    for repo in repos:
        print(f"repository {repo['id']}  path {repo['path']}  experiments in {repo['experimentsPath']}")
        if args.repo and args.repo != repo["id"]:
            continue
        for exp in get(f"/repositories/{repo['id']}/experiments")["experiments"]:
            print(f"  experiment {exp['id']}  dataset {exp.get('datasetName')}  primary {exp.get('primaryMetric')}  file {exp.get('filePath')}")
    runs = get("/repositories/experiment-runs?limit=10")["runs"]
    print(f"\nrecent runs ({len(runs)})")
    for r in runs:
        hours = age_hours(r.get("createdAt"))
        stale = "  <- likely orphaned" if r["status"] in ("queued", "running") and hours and hours > 3 else ""
        print(f"  {r['id']}  {r['experimentId']:<26} {r['status']:<10} {r.get('createdAt')}{stale}")


main()
