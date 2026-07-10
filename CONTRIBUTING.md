# Contributing to qwery-eval

Thank you for your interest in contributing! Contributions are very welcome. We appreciate first-time contributors and are happy to help you get started.

## Code Contributions

Most issues open for contribution are tagged with [good first issue](https://github.com/Guepard-Corp/qwery-core/issues?q=is%3Aopen+is%3Aissue+label%3A%22good+first+issue%22) or [help-welcome](https://github.com/Guepard-Corp/qwery-core/issues?q=is%3Aopen+is%3Aissue+label%3Ahelp-welcome).

## Contributions we accept

- **Backend (`apps/ai-agent-eval`)** — Hono/Bun HTTP controllers, use-cases, domain metrics, OTLP ingest, queue/worker, Postgres/JSON/ClickHouse storage adapters, LLM-judge adapters, red-team checks, benchmark datasource importers.
- **Frontend (`apps/ai-agent-eval-ui`)** — Next.js 14 dashboard pages, observability explorer, dataset/metric/experiment/pipeline/red-team UI components, `lib/api/*` clients, SSE handling.
- **Tracing SDKs (`packages/tracing-sdk`, `packages/tracing-sdk-python`)** — trace emission, batching, retries, wrappers (`tracedLLM`, `tracedTool`, `tracedRetriever`).
- **Shared eval tooling (`tooling/evals`)** — shared metric/scorer utilities.
- **Benchmark imports** — BIRD, WikiSQL, Spider, Spider2-lite, RelBench datasource converters and importers.
- **Evaluations** — offline/online evaluation logic, LLM-as-judge rubrics, CLHF (metric feedback, calibration, adaptive metrics), safety metrics.
- **Docs, schema migrations, and tests.**

## Standard contribution workflow

1. Fork the qwery-eval repository.
2. Clone the repository locally.
3. Create a branch for your feature/bug fix with the format `{YOUR_USERNAME}/{FEATURE-BUG}` (e.g. `jdoe/fix-sse-reconnect`).
4. Make and commit changes.
5. Push your local branch to your fork.
6. Submit a Pull Request so we can review your changes.
7. [Link an existing Issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue) that doesn't include the needs-triage label to your Pull Request. Pull requests without an issue attached take longer to review.
8. Write a PR title and description that follows the [Pull Request Handbook](docs/contribution/pull-request-guide.md).
9. A maintainer will trigger the CI tests for you and review the code.
10. Review and respond to feedback and questions from maintainers.
11. Merge the contribution.

## Development setup

See the root [`README.md`](./README.md) for prerequisites, environment configuration, and the `pnpm dev:backend` / `pnpm dev:ui` / `pnpm worker` / `pnpm test` / `pnpm lint` / `pnpm typecheck` commands.

## A good starting point for contributing to open source projects

- [first-contributions](https://github.com/firstcontributions/first-contributions): a hands-on tutorial that walks you through the contribution workflow on GitHub.