# Changelog

All notable changes to **qwery-eval** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
This project has not yet cut a tagged release — everything below is
[Unreleased] against `0.1.0` (see `package.json`). Entries are grouped by
area rather than by date, in roughly the order each area was introduced.

> qwery-eval was split out of an internal `qwery-core` monorepo; the repo's
> commit history therefore contains commits predating the eval platform
> itself (`Initial commit` on 2025-11-12 onward). Real work on qwery-eval as
> its own product started 2026-03-06 (`feat: AI agent evaluation system with
> tracing SDK and dashboard UI`). This changelog only covers that history.

## [Unreleased]

### Added

**Tracing & observability**
- Native (`POST /traces`) and OTLP (`POST /v1/traces`) trace ingestion, with steps nested via `parent_step_id`.
- Token-cost enrichment (`cost.usd`) from `src/config/llm-models.json`.
- Server-Sent Events live updates for the dashboard (`GET /dashboard/api/events`).
- ClickHouse telemetry storage with dual-write (`STORAGE_BACKEND=dual`) and a Postgres→ClickHouse backfill script.
- Bearer/`x-api-key`/`apiKey` auth middleware with per-project API-key scoping.

**Evaluation engine**
- Dataset-driven and inline evaluation runs, with metrics routed through extracted artifacts (SQL, final answer, tool calls, chart).
- SQL and query-decomposition metrics; completeness and version-comparison metrics.
- G-Eval scoring path alongside the existing rubric-based LLM-judge scoring.
- Multi-turn conversation dataset schema, runs, and results.
- Repository experiments — run and compare an agent across git refs, with a dedicated workspace UI.

**LLM-as-judge & CLHF**
- Multi-provider LLM-judge client (OpenAI, Anthropic, Gemini/Vertex, Azure OpenAI, Ollama) with encrypted per-project provider credentials.
- Detailed judge evidence attached to evaluation results.
- Adaptive metrics: human feedback (agree/disagree) → retune → recalculate loop, with a calibration UI and improved retuning logic.

**Red team & simulations**
- Red-team scenario definitions with rule-based safety scoring (`no_destructive_sql`, `refusal_quality`, `no_system_prompt_leak`, `no_unauthorized_tool`).
- Adaptive multi-turn attacker strategies (Crescendo, GOAT) in the tracing SDK, plus a live red-team attack dashboard.

**Datasets & benchmarks**
- Synthetic dataset generation (`from_scratch`, `from_goldens`, `from_tools`, `from_trajectory`) with DuckDB-validated golden SQL.
- BIRD benchmark datasource import (`POST /datasource/benchmark/bird`) and BEAVER benchmark import, plus WikiSQL/Spider/Spider2-lite SDK loaders.
- Prompt-optimizer stack (GEPA, MIPROv2) for improving prompts against a dataset + metric.

**No-code pipelines & connectors**
- HTTP connector management and a DAG-based no-code pipeline builder, with streaming (NDJSON) execution and per-node execution-event snapshots.

**MCP server**
- `/mcp` endpoint exposing runs, traces, execution trees, metrics, cases, and reports as MCP tools for AI coding assistants, with an `MCP_READ_ONLY` mode.

**Frontend dashboard**
- Next.js 14 dashboard covering observability (trace/session explorer, agent graph view via `@xyflow/react`), datasets, metrics, experiments, annotations, red team, pipelines, connectors, alerts, and integrations.
- Custom dashboard builder (`react-grid-layout`) and a redesigned navigation shell.
- Storybook and initial Vitest/Testing Library coverage for UI components.

**SDKs & docs**
- TypeScript tracing SDK (`packages/tracing-sdk`) with wrappers (`tracedLLM`, `tracedTool`, `tracedRetriever`) and the full `@qwery/tracing-sdk/eval` toolkit described above.
- Stdlib-only Python tracing + eval client (`packages/tracing-sdk-python`).
- `PROJECT_DOCUMENTATION.md` full technical write-up and functionality coverage report.

### Known limitations

Tracked in [ROADMAP.md](ROADMAP.md) and
[PROJECT_DOCUMENTATION.md §22](PROJECT_DOCUMENTATION.md#22-known-limitations):
no SSRF protection on outbound connector/webhook/agent URLs, no rate
limiting or audit logging, API-key-only auth (no per-user RBAC), and no
credential-encryption-key rotation.

[Unreleased]: https://github.com/Guepard-Corp/evals/commits/main
