# Pull request handbook

This topic explains how to title and describe pull requests against
qwery-eval.

## Pull request title conventions

Start the title with an emoji, then the area, then the change. For example:
`✨ tracing-sdk: add MIPROv2 prompt optimizer`.

| Pull request type | Emoji | Examples |
|---|---|---|
| New capability (a new metric, benchmark, red-team strategy, MCP tool, dashboard view, …) | 🎉 | 🎉 evaluation: add `context_precision` LLM-judged metric |
| Enhancement to something existing | ✨ | ✨ tracing-sdk: add MIPROv2 prompt optimizer |
| Bug fix | 🐛 | 🐛 observability: fix bulk spans loading |
| Documentation (updates or new entries) | 📝 | 📝 README: document the MCP server |
| Breaking change | 🚨 | 🚨 evaluation: change `MetricResult` score range to 0–1 |

Don't add an emoji to refactors, formatting, or other changes with no
user-visible effect.

If a change spans more than one type at once, split it into multiple pull
requests — this keeps review scoped and makes `CHANGELOG.md` entries
meaningful.

## Where a change usually lands

Match your PR to the areas in [CONTRIBUTING.md](../../CONTRIBUTING.md#contributions-we-accept):
backend (`apps/ai-agent-eval`), frontend (`apps/ai-agent-eval-ui`), the
tracing SDKs (`packages/tracing-sdk`, `packages/tracing-sdk-python`), shared
eval tooling (`tooling/evals`), benchmark importers, or evaluation logic
(metrics, rubrics, CLHF, safety). Cross-cutting changes (e.g. a new metric
that needs backend scoring **and** a UI column **and** an SDK type) are fine
as one PR as long as they're one logical change.

## Descriptions

Give reviewers enough context to review without asking follow-up questions.
Include:

1. **Background** — why this change is needed (a bug report, a missing
   metric, a security gap from [PROJECT_DOCUMENTATION.md §22](../../PROJECT_DOCUMENTATION.md#22-known-limitations), …).
2. **What changed** — the problem and the approach taken, not a restatement
   of the diff.
3. **Where to start reading** — the files reviewers should look at first,
   and any files they can skip (generated code, snapshot updates, …).

For backend changes touching persistence, note whether both the Postgres and
JSON-file adapters were updated (see
[PROJECT_DOCUMENTATION.md §23.3](../../PROJECT_DOCUMENTATION.md#23-developer-guide))
— reviewers will ask if one was missed.
