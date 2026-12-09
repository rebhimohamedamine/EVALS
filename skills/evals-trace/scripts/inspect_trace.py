"""List or summarize Evals traces (read-only, secrets stripped).

    EVAL_API_KEY=... EVAL_PROJECT_ID=... [EVAL_BASE_URL=http://localhost:4097] \
        python skills/evals-trace/scripts/inspect_trace.py [--status failed] [--limit 10]
        python skills/evals-trace/scripts/inspect_trace.py --id <traceId> [--json]

Uses the native API (/traces), so it only sees traces written with the same
API key. The `apiKey` field the backend echoes on each trace is always removed.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = os.environ.get("EVAL_BASE_URL", "http://localhost:4097").rstrip("/")
KEY = os.environ.get("EVAL_API_KEY", "").strip()


def get(path, params=None):
    query = "?" + urllib.parse.urlencode({k: v for k, v in (params or {}).items() if v is not None}) if params else ""
    req = urllib.request.Request(BASE + path + query, headers={"Authorization": f"Bearer {KEY}"})
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            return json.load(res)
    except urllib.error.HTTPError as err:
        sys.exit(f"HTTP {err.code} on {path}: {err.read().decode()[:300]}")


def redact(trace):
    trace = dict(trace)
    trace.pop("apiKey", None)
    return trace


def one_line(value, width=70):
    text = value if isinstance(value, str) else json.dumps(value, default=str)
    text = " ".join(text.split())
    return text if len(text) <= width else text[: width - 1] + "…"


def summarize(trace):
    steps = trace.get("steps", [])
    print(f"trace   {trace['id']}")
    print(f"project {trace['projectId']}  conversation {trace.get('conversationId')}  origin {trace.get('origin')}")
    print(f"agent   {trace['agentVersion']}  model {trace['modelName']}")
    print(f"status  {trace['status']}  latency {trace.get('totalLatencyMs')} ms  tokens {trace['totalTokenUsage']['totalTokens']}")
    print(f"input   {one_line(trace.get('input'))}")
    print(f"output  {one_line(trace.get('output'))}")
    if trace.get("error"):
        print(f"error   {trace['error']}")
    print(f"steps   {len(steps)}")
    for s in sorted(steps, key=lambda x: x["sequence"]):
        tokens = (s.get("tokenUsage") or {}).get("totalTokens")
        parent = f" <-{s['parentId'][:6]}" if s.get("parentId") else ""
        err = f"  ERROR: {s['error']}" if s.get("error") else ""
        print(f"  {s['sequence']:>2} {s['type']:<10} {s['name']:<24} {s['latencyMs']:>6} ms"
              f"{'  ' + str(tokens) + ' tok' if tokens else ''}{parent}{err}")
    findings = []
    if trace["status"] == "running":
        findings.append("still `running`: complete()/fail() missing or not flushed")
    types = {s["type"] for s in steps}
    if trace["status"] != "running" and not steps:
        findings.append("no steps recorded: wrappers not on the executed path, steps rejected, or no flush")
    if "llm_call" in types and trace["totalTokenUsage"]["totalTokens"] == 0:
        findings.append("llm_call steps present but 0 tokens: usage mapping missing")
    if trace["status"] == "failed" and not any(s.get("error") for s in steps):
        findings.append("failed trace without a failing step: error happened outside instrumented calls")
    slowest = sorted(steps, key=lambda s: s["latencyMs"], reverse=True)[:1]
    if slowest and slowest[0]["latencyMs"] > 0:
        findings.append(f"slowest step: {slowest[0]['name']} ({slowest[0]['latencyMs']} ms)")
    for f in findings:
        print(f"note    {f}")


def main():
    if not KEY:
        sys.exit("Set EVAL_API_KEY (and EVAL_PROJECT_ID for listing).")
    ap = argparse.ArgumentParser()
    ap.add_argument("--id")
    ap.add_argument("--project", default=os.environ.get("EVAL_PROJECT_ID"))
    ap.add_argument("--status", choices=["running", "completed", "failed"])
    ap.add_argument("--conversation")
    ap.add_argument("--limit", type=int, default=10)
    ap.add_argument("--json", action="store_true", help="print redacted JSON instead of a summary")
    args = ap.parse_args()

    if args.id:
        trace = redact(get(f"/traces/{args.id}"))
        print(json.dumps(trace, indent=2, default=str)) if args.json else summarize(trace)
        return

    traces = get("/traces", {"projectId": args.project, "status": args.status,
                             "conversationId": args.conversation, "limit": args.limit})
    traces = [redact(t) for t in traces]
    if args.json:
        print(json.dumps(traces, indent=2, default=str))
        return
    print(f"{len(traces)} trace(s) (list view: step lists are a summary, use --id for detail)")
    for t in traces:
        print(f"{t['id']}  {t['status']:<9} {t['startedAt']}  {t['agentVersion']:<22} {one_line(t.get('input'), 40)}")


main()
