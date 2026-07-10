# Architecture Upgrade Roadmap

> From local eval/tracing tool → production-shaped observability + evaluation platform.

**Baseline:** [00-baseline.md](./00-baseline.md)

---

## Target architecture

```mermaid
flowchart TB
  subgraph agents [Agents]
    A[Your Agent]
  end

  subgraph sdk [tracing-sdk]
    SDK[TracingSdk + FlushWorker]
    OTel[OTel exporter - Phase 4]
  end

  subgraph edge [Edge - Phase 1]
    GW[API Gateway / Auth]
  end

  subgraph api [ai-agent-eval API]
    TR[Trace ingest]
    EV[Evaluation API]
    RT[Red team API]
  end

  subgraph queue [Job queue - Phase 2]
    Q[(Redis / SQS / PG queue)]
    W1[Eval worker]
    W2[Judge worker]
    W3[Pipeline worker]
  end

  subgraph storage [Split storage - Phase 3]
    TDB[(Trace store)]
    EDB[(Eval store)]
    CFG[(Config / metadata)]
  end

  subgraph ui [ai-agent-eval-ui]
    UI[Dashboard]
  end

  A --> SDK
  SDK --> GW
  OTel -.-> GW
  GW --> TR
  GW --> EV
  GW --> RT
  EV --> Q
  TR --> TDB
  EV --> EDB
  RT --> EDB
  Q --> W1
  Q --> W2
  Q --> W3
  W1 --> EDB
  W2 --> EDB
  W3 --> EDB
  CFG --> GW
  UI --> GW
```

---

## Phase 0 — Baseline (current)

Document the as-is system: data flows, route/auth inventory, persistence modes, and known gaps. Add `pnpm check` as a safety gate before architectural changes. **No runtime behavior changes.**

Deliverables: [00-baseline.md](./00-baseline.md), this roadmap, green `pnpm check`.

---

## Phase 1 — Auth and API boundary

Introduce a consistent authentication layer at the API edge. All dashboard and evaluation **read** routes require a validated API key or session token; write routes enforce tenant/project scope derived from that credential. Replace the pattern of silently using `DASHBOARD_API_KEY` from server env on reads with per-request validation (while keeping a dev bypass for local JSON mode). Add CORS and rate-limit policies suitable for a single-tenant or multi-tenant deployment. The UI sends credentials on every request; red-team and eval mutation endpoints are no longer open on localhost.

---

## Phase 2 — Durable job queue

Extract long-running work from the HTTP request thread: evaluation run execution, LLM judge metric runs, no-code pipeline runs, and repository experiments. Replace the judge worker's `sleep` polling loop with queue consumers that support retry, dead-letter, and concurrency limits. HTTP handlers enqueue jobs and return run IDs immediately; workers update run status in storage. `pg_notify` becomes an optimization, not the primary scheduling mechanism.

---

## Phase 3 — Split storage

Separate concerns that today share one Postgres database or one JSON tree. Traces (high volume, short retention) move to a dedicated trace store with TTL/compaction. Evaluation datasets, runs, and results use an eval-optimized schema (or separate database). Configuration artifacts (pipelines, judge integrations, alert rules, prompts) use a config store with encryption at rest. Red team runs persist durably instead of in-memory. JSON file mode remains for local dev but mirrors the same logical boundaries under `data/`.

---

## Phase 4 — Close the eval loop

Monitors (online eval on live traces), multi-turn simulation runner, alert webhooks, annotation review queues, and `feature-map.json`. See [04-phase4.md](./04-phase4.md) and [TARGET-ARCHITECTURE.md](./TARGET-ARCHITECTURE.md).

---

## Phase 4 (legacy note) — OpenTelemetry and production operations

Add OTel-native trace ingest (gRPC/HTTP OTLP) alongside the existing SDK HTTP API, with conversion to the internal trace model. Export metrics and structured logs from workers and API handlers. Define deployment topology (API replicas, worker pools, managed Postgres, object storage for large artifacts). Document SLOs, backup/restore, and migration path from JSON-file dev setups to hosted infrastructure.

---

## How to use this folder

Point new engineering sessions at:

1. [00-baseline.md](./00-baseline.md) — what exists today
2. [ROADMAP.md](./ROADMAP.md) — where we're going
3. [red-team-roadmap.md](./red-team-roadmap.md) — red-team subsystem plan (build-vs-adopt-DeepTeam decision, vulnerability registry phases)
4. Phase-specific docs (added in future PRs) under `docs/architecture-upgrade/`
