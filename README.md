<p align="center">
  <img src="resources/evals-logo.svg" alt="evals logo" width="64" height="64">
</p>
<h1 align="center" style="border-bottom: none">evals</h1>
<p align="center">
  <b>Observability and evaluation for AI agents — especially data and SQL agents.</b><br>
  Trace what your agent actually did, score it against datasets and live traffic, then iterate. One dashboard, one API, one SDK.
</p>

<div align="center">

[![License](https://img.shields.io/badge/license-Elastic%202.0-blue)](LICENCE)
[![Build](https://github.com/rebhimohamedamine/EVALS/actions/workflows/ci.yml/badge.svg)](https://github.com/rebhimohamedamine/EVALS/actions/workflows/ci.yml)
[![TypeScript SDK](https://img.shields.io/badge/npm-%40evals%2Ftracing--sdk-cb3837)](packages/tracing-sdk/README.md)
[![Python SDK](https://img.shields.io/badge/pip-evals--tracing--sdk-3776AB)](packages/tracing-sdk-python/README.md)

</div>

<p align="center">
  <a href="https://guepard.run">Website</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#docs">Docs</a> ·
  <a href="https://github.com/rebhimohamedamine/EVALS/issues">Issues</a>
</p>

<p align="center">
  <img src="resources/agent-map-screenshot.png" alt="evals Agent map screenshot — route, summary metrics, and insight cards" width="900">
</p>

## What is evals?

Works with any agent stack: send traces, run datasets, and score production traffic. Built for teams that need regression testing, production tracing, and LLM-as-judge scoring without assembling a pile of tools.

- **Trace the full run** — LLM calls, tools, retrievals, and SQL. Native API, first-party OpenAI/LangChain adapters, or OpenTelemetry/OTLP.
- **Evaluate offline and online** — datasets, heuristic + LLM-judge metrics, live monitors, webhook alerts.
- **Tune judges with humans** — reviewers agree/disagree with scores; the system retunes the judge to match (CLHF).
- **Optimize prompts automatically** — GEPA and MIPROv2 search over a golden dataset, scored by the same metric engine.
- **Red-team and simulate** — adversarial multi-turn attacks and LLM user simulators, scored turn by turn.
- **SQL-native** — execution accuracy, BIRD / WikiSQL / Spider / BEAVER imports, DuckDB scoring.

```
Your agent  ──tracing-sdk──►  evals  ──►  dashboard
                              Postgres + ClickHouse
```

<a id="quick-start"></a>

## ⚡ Quick Start

Docker is the supported way to run the app. Postgres (config, auth, evals) and ClickHouse (traces) are both required and included.

```bash
git clone https://github.com/rebhimohamedamine/EVALS.git
cd EVALS
docker compose up -d --build
```

First build takes a few minutes. Then migrate once:

```bash
docker compose exec backend bun run src/infrastructure/persistence/migrate.ts
docker compose exec backend bun run src/infrastructure/clickhouse/migrate.ts
```

Open **http://localhost:3080**. Health: `GET /health` and `GET /health/db`.

On first visit, complete bootstrap (create the site admin). The UI shows the minted `integratorApiKey` once (copyable `.env` + MCP snippets) — set that as `EVAL_API_KEY` in your agent's environment. Creating a project or minting keys in **Settings → API keys** uses the same one-time reveal. See [docs/integrator-auth.md](docs/integrator-auth.md).

```bash
docker compose down        # stop (data kept)
docker compose down -v     # stop and wipe data
```

On a server, set the public origin **before** the first build:

```bash
export NEXT_PUBLIC_EVALS_API_BASE_URL=https://evals.yourcompany.com
docker compose up -d --build
```

## Send traces

```bash
pnpm add @evals/tracing-sdk
```

```typescript
import { TracingSdk } from "@evals/tracing-sdk";

const sdk = new TracingSdk({
  baseUrl: process.env.EVAL_BASE_URL ?? "http://localhost:3080",
  apiKey: process.env.EVAL_API_KEY!,
  failSilently: true,
});

const session = await sdk.startTrace({
  projectId: process.env.EVAL_PROJECT_ID!, // project slug the key can access
  agentVersion: "1.0.0",
  modelName: "gpt-4o", // required
  input: userQuery,
});

session.complete({ output: finalAnswer });
await sdk.flush(); // required before a short-lived process exits
```

`projectId`, `agentVersion`, `modelName` and `input` are all required by `POST /traces`. `complete`/`fail` are queued, so `flush()` is what guarantees delivery.

OTLP ingest: `POST http://localhost:3080/v1/traces` (JSON or protobuf). It returns `202 {jobId, status:"queued"}` and is processed by the worker container, so the `worker` service must be running.

Python: [`packages/tracing-sdk-python`](packages/tracing-sdk-python/README.md). Full SDK surface: [`packages/tracing-sdk`](packages/tracing-sdk/README.md).

<a id="what-you-get"></a>

## 📦 What you get

| | |
|---|---|
| **Tracing** | Native traces + OTLP, cost/latency on every span |
| **Offline eval** | Datasets, heuristic + LLM-judge metrics, version compare |
| **Online** | Sample live traces, monitors, webhook alerts |
| **CLHF** | Human feedback → retune judge → recalculate |
| **Prompt optimization** | GEPA / MIPROv2 search, few-shot demo bootstrapping |
| **Red team** | Crescendo / GOAT-style attacks, safety metrics |
| **Simulations** | Multi-turn LLM user simulator |
| **Benchmarks** | BIRD, BEAVER, WikiSQL, Spider, Spider2-lite |
| **MCP** | Runs, traces, metrics as tools for coding assistants |

<a id="faq"></a>

## ❓ FAQ

#### Is evals open source?

The source is available in this repository under the Elastic License 2.0 (see [License](#license)) — you can read it, self-host it, and modify it, but you can't resell it as a hosted/managed service or strip its license-key functionality.

#### Can I self-host evals?

Yes, that's the primary way to run it. `docker compose up` brings up the backend, UI, worker, Postgres, and ClickHouse together; see [Quick Start](#quick-start).

#### Does evals support AI agent tracing?

Yes — LLM calls, tool calls, retrievals, and SQL execution, captured as a span tree per trace, via the native SDK (TypeScript/Python) or OpenTelemetry/OTLP.

#### Is evals tied to a specific agent framework?

No. Ingestion is framework-agnostic: use the tracing SDK directly, a first-party OpenAI/LangChain adapter, or raw OTLP from any OpenTelemetry-instrumented stack.

#### Does evals do anything SQL-specific?

Yes — execution-accuracy scoring and benchmark importers for BIRD, WikiSQL, Spider, Spider2-lite and BEAVER, plus DuckDB-backed scoring, on top of the general-purpose tracing/evaluation platform.

<a id="docs"></a>

## 📚 Docs

- [Agent guide](AGENTS.md) — architecture, commands, conventions
- [Backend architecture](apps/ai-agent-eval/ARCHITECTURE.md)
- [Framework adapters](docs/framework-adapters.md) — OpenAI, LangChain, OTEL-only stacks
- [TypeScript SDK](packages/tracing-sdk/README.md) · [Python SDK](packages/tracing-sdk-python/README.md)
- [Integration guide](integration-of-eval-framework.md)
- [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)

<details>
<summary>Local development</summary>

For contributing, not for running the product. Docker for databases, app on the host:

```bash
docker compose up -d postgres clickhouse
pnpm install
pnpm migrate && pnpm migrate:clickhouse
pnpm dev:backend    # :4097
pnpm dev:ui         # :3001
pnpm worker
```

Point `apps/ai-agent-eval/.env` at `localhost:5434` (Postgres) and `localhost:8124` (ClickHouse). Conventions: [AGENTS.md](AGENTS.md). Quality: `pnpm check`.
</details>

<a id="license"></a>

## License

Elastic License 2.0 — free to read, self-host, and modify; not for reselling as a hosted/managed service. See [LICENCE](LICENCE).
