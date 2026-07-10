# Target architecture (post-upgrade)

> End state after Phases 1–4 of the qwery-eval architecture upgrade.

## System diagram

```mermaid
flowchart TB
  subgraph agents [Agents and simulators]
    A[Production agent]
    SIM[Simulation runner]
    SDK[tracing-sdk / OTLP]
  end

  subgraph edge [API edge - Phase 1]
    AUTH[Bearer auth + project scope]
  end

  subgraph api [ai-agent-eval Hono API]
    TR[Trace ingest / OTLP]
    MON[Online monitors CRUD]
    EV[Evaluation + datasets]
    SIM_API[Simulations API]
    RT[Red team API]
    ANN[Annotations + queues]
    ALR[Alert rules + history]
    SSE[Dashboard SSE]
  end

  subgraph queue [pg-boss queue - Phase 2]
    Q[(Job queue)]
    W_EVAL[eval.run.execute]
    W_JUDGE[judge.interaction]
    W_MON[monitor.eval]
    W_OTLP[trace.ingest.otlp]
  end

  subgraph storage [Split storage - Phase 3]
    PG[(Postgres config)]
    CH[(ClickHouse telemetry)]
    JSON[(JSON dev fallback)]
  end

  subgraph ui [ai-agent-eval-ui]
    OBS[Observability]
    EXP[Experiments]
    ANN_UI[Annotation queues]
  end

  A --> SDK
  SIM --> TR
  SDK --> AUTH
  AUTH --> TR
  AUTH --> MON
  AUTH --> EV
  AUTH --> SIM_API
  AUTH --> RT
  AUTH --> ANN
  AUTH --> ALR

  TR --> CH
  TR --> PG
  TR --> JSON
  TR --> SSE

  MON --> Q
  Q --> W_MON
  W_MON --> CH
  W_MON --> SSE
  W_MON --> ALR

  EV --> Q
  Q --> W_EVAL
  Q --> W_JUDGE
  W_EVAL --> CH
  W_EVAL --> PG

  SDK --> Q
  Q --> W_OTLP
  W_OTLP --> CH

  ALR --> Webhook[Customer webhook]

  UI --> AUTH
  SSE --> OBS
  ANN --> ANN_UI
```

## Storage responsibilities

| Concern | Primary store | Notes |
|---------|---------------|-------|
| Trace summaries + spans | ClickHouse | Partitioned by month; dual-write to Postgres/JSON in dev |
| Eval result facts | ClickHouse `eval_results` | Batch runs + online monitor results |
| Datasets, eval run metadata | Postgres / JSON | Config and experiment definitions |
| Monitors, alert rules | Postgres / JSON | Sample rate + trigger config |
| Annotation queues | JSON file | Pending → reviewed workflow |
| Red team runs | Postgres (migration) | In-memory store being replaced |

## Product loop (Phase 4)

```mermaid
flowchart LR
  Trace[Live trace] --> Monitor[Online monitor]
  Monitor --> Result[Eval result]
  Result --> Alert[Alert rule]
  Alert --> Hook[Webhook]
  Trace --> Review[Annotation queue]
  Trace --> Export[Dataset export]
  Export --> Experiment[Offline experiment]
  Sim[Simulation] --> Trace
```

## Phase index

| Phase | Doc | Theme |
|-------|-----|-------|
| 0 | [00-baseline.md](./00-baseline.md) | As-is inventory |
| 1 | [01-phase1.md](./01-phase1.md) | Auth + API boundary |
| 2 | [02-phase2.md](./02-phase2.md) | Queue + SSE |
| 3 | [03-phase3.md](./03-phase3.md) | ClickHouse telemetry split |
| 4 | [04-phase4.md](./04-phase4.md) | Monitors, simulations, alerts, queues |

## Out of scope (current upgrade)

- AI Gateway (LangWatch Go data plane)
- Enterprise SSO / fine-grained RBAC
- MCP server and external skills registry

See [feature-map.json](../../feature-map.json) for feature → route mapping.
