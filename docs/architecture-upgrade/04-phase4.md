# Phase 4 — Close the eval loop

> Monitors, simulations, alerts, and annotation queues complete the product loop: **trace → monitor → eval → alert → dataset → experiment**.

## Prerequisites

- ClickHouse trace store (Phase 3)
- pg-boss queue + dashboard SSE (Phase 2)
- Bearer auth + project scoping (Phase 1)

## Product loop

```mermaid
flowchart LR
  Agent[Production agent] --> Trace[Trace ingest]
  Trace --> Monitor[Online monitor]
  Monitor --> EvalFact[eval_results in ClickHouse]
  EvalFact --> Alert[Alert rules]
  Alert --> Webhook[Webhook dispatch]
  Trace --> Queue[Annotation queue]
  Queue --> Review[Human review]
  Sim[Simulation runner] --> Trace
  Trace --> Dataset[Dataset export]
  Dataset --> Experiment[Offline experiment]
```

## Task map

| Task | Deliverable | API |
|------|-------------|-----|
| 4.1 Monitors | Sample live traces, run rubric eval async | `POST /evaluation/monitors`, `GET /evaluation/monitors/:id/results` |
| 4.2 Simulations | Multi-turn user simulator + step judge | `POST /evaluation/simulations/run` |
| 4.3 Alerts | Trigger on eval score / errors / red team | `POST /alerts/rules`, `GET /alerts/history` |
| 4.4 Annotation queues | Pending → reviewed workflow | `POST /annotations/queues`, `POST .../assign`, `POST .../review` |
| 4.5 Feature map | `feature-map.json` at repo root | — |
| 4.6 Docs | This file + updated target architecture | — |

## Monitors (4.1)

Postgres table `monitors` (JSON fallback when `DATABASE_URL` unset):

- `projectId`, `name`, `rubricId` / `metricPackId`, `sampleRate` (0–1), `enabled`

On `trace.completed`, matching monitors enqueue `monitor.eval`. Worker runs `EvaluateTraceMonitorUseCase`, writes to ClickHouse `eval_results` (run id `monitor:{monitorId}:{traceId}`), emits `monitor.eval.completed` SSE.

## Simulations (4.2)

`POST /evaluation/simulations/run` body:

```json
{
  "projectId": "demo",
  "scenarioDescription": "User wants a SQL chart",
  "criteria": [{ "id": "helpful", "description": "Produces valid SQL" }],
  "target": { "kind": "url", "url": "https://agent.example/chat" },
  "maxTurns": 3
}
```

Each turn: user simulator → agent target → `llm_call` + optional `tool_call` steps → step judge. Run completes as a normal trace.

Spec: `specs/simulations/multi-turn.feature`

## Alerts (4.3)

Extended alert rules:

| Trigger | Fires when |
|---------|------------|
| `eval.score.below` | Monitor / eval score < `scoreThreshold` |
| `error.rate.above` | Trace completes with `failed` status |
| `red_team.fail` | Red team run fails (hook TBD) |
| `metric.threshold` | Reserved for windowed metric rules |

Webhook payload is Slack-compatible JSON (`text` + `attachments`).

## Annotation queues (4.4)

JSON-backed queues (`annotation-queues.json`):

- Create queue per project
- Assign trace ids → `pending`
- Review → `reviewed`

Minimal UI: **Annotations** project page → **Review Queues** panel.

## Verification

```bash
cd apps/ai-agent-eval
pnpm test src/infrastructure/http/__tests__/phase4-product-loop.integration.test.ts
pnpm typecheck
```

Integration test covers: monitor + queue worker, 3-turn simulation trace, alert webhook + history, annotation queue assign/review.

## Out of scope

- AI Gateway
- Enterprise SSO / RBAC (project API keys only)
