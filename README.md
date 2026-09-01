# evals

Observability and evaluation for AI agents — especially data and SQL agents.

Works with any agent stack: send traces, run datasets, and score production traffic.

Trace what your agent actually did, score it against datasets and live traffic, then iterate. One dashboard, one API, one SDK.

<p align="center">
  <a href="https://guepard.run">Website</a> ·
  <a href="AGENTS.md">Docs</a> ·
  <a href="https://github.com/Guepard-Corp/evals/issues">Issues</a>
</p>

## Why evals?

Built for teams that need regression testing, production tracing, and LLM-as-judge scoring without assembling a pile of tools.

- **Trace the full run** — LLM calls, tools, retrievals, and SQL. Native API, first-party OpenAI/LangChain adapters, or OpenTelemetry/OTLP.
- **Evaluate offline and online** — datasets, heuristic + LLM-judge metrics, live monitors, webhook alerts.
- **Tune judges with humans** — reviewers agree/disagree with scores; the system retunes the judge to match (CLHF).
- **Red-team and simulate** — adversarial multi-turn attacks and LLM user simulators, scored turn by turn.
- **SQL-native** — execution accuracy, BIRD / WikiSQL / Spider / BEAVER imports, DuckDB scoring.

```
Your agent  ──tracing-sdk──►  evals  ──►  dashboard
                              Postgres + ClickHouse
```

## Launch

Docker is the supported way to run the app. Postgres (config, auth, evals) and ClickHouse (traces) are both required and included.

```bash
git clone https://github.com/Guepard-Corp/evals.git
cd evals
docker compose up -d --build
```

First build takes a few minutes. Then migrate once:

```bash
docker compose exec backend bun run src/infrastructure/persistence/migrate.ts
docker compose exec backend bun run src/infrastructure/clickhouse/migrate.ts
```

Open **http://localhost:3080**. Health: `GET /health` and `GET /health/db`.

On first visit, complete bootstrap (create the site admin). The response includes an `integratorApiKey` — set that as `EVAL_API_KEY` in your agent's environment. Mint additional keys in **Settings → API keys**. See [docs/integrator-auth.md](docs/integrator-auth.md).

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
  baseUrl: "http://localhost:3080",
  apiKey: process.env.EVAL_API_KEY,
  failSilently: true,
});

const session = await sdk.startTrace({
  projectId: "my-project",
  agentVersion: "1.0.0",
  input: userQuery,
});

await session.complete({ output: finalAnswer });
```

OTLP ingest: `POST http://localhost:3080/v1/traces`.

Python: [`packages/tracing-sdk-python`](packages/tracing-sdk-python/README.md). Full SDK surface: [`packages/tracing-sdk`](packages/tracing-sdk/README.md).

## What you get

| | |
|---|---|
| **Tracing** | Native traces + OTLP, cost/latency on every span |
| **Offline eval** | Datasets, heuristic + LLM-judge metrics, version compare |
| **Online** | Sample live traces, monitors, webhook alerts |
| **CLHF** | Human feedback → retune judge → recalculate |
| **Red team** | Crescendo / GOAT-style attacks, safety metrics |
| **Simulations** | Multi-turn LLM user simulator |
| **Benchmarks** | BIRD, BEAVER, WikiSQL, Spider, Spider2-lite |
| **MCP** | Runs, traces, metrics as tools for coding assistants |

## Docs

- [Agent guide](AGENTS.md) — architecture, commands, conventions
- [Backend architecture](apps/ai-agent-eval/ARCHITECTURE.md)
- [Framework adapters](docs/framework-adapters.md) — OpenAI, LangChain, OTEL-only stacks
- [TypeScript SDK](packages/tracing-sdk/README.md) · [Python SDK](packages/tracing-sdk-python/README.md)
- [Integration guide](integration-of-eval-framework.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Roadmap](ROADMAP.md)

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

## License

Elastic License 2.0 — see [LICENCE](LICENCE).
