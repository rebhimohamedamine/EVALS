# qwery-eval Roadmap

This roadmap tracks where **qwery-eval** (the observability + evaluation
platform in this repo) is headed. It is a living document grounded in the
gaps identified in [PROJECT_DOCUMENTATION.md §22](PROJECT_DOCUMENTATION.md#22-known-limitations)
and [§16 Security](PROJECT_DOCUMENTATION.md#16-security) — not a marketing
timeline. There are no target dates until an item is actively in progress.

## Shipped

The current `0.1.0` (unreleased) state already covers, end to end: native +
OTLP tracing, offline evaluation (heuristic + LLM-judge metrics across
span/trace/session scope), online monitors + webhook alerts, the CLHF
feedback → retune → recalculate loop, red-team attacks (Crescendo/GOAT) with
safety metrics, multi-turn simulations, dataset creation (manual/from-traces/
synthetic/benchmark), no-code pipelines, repository experiments (git-ref
A/B), an MCP server, and TypeScript + Python SDKs. See
[CHANGELOG.md](CHANGELOG.md) for the itemized history.

## Now — hardening for anything beyond a trusted local/team deployment

These are the highest-priority gaps because they determine whether an
instance can safely be exposed beyond a single trusted team:

- **SSRF protection.** Connector URLs, alert webhook URLs, file-reader HTTP
  URLs, and simulation/agent URLs are validated only for format
  (`z.url()`) today — no private-IP/loopback blocklist. This is the
  single most important hardening item before allowing untrusted users to
  configure connectors/webhooks.
- **Rate limiting** on ingest and API routes — none exists today.
- **Audit logging**, especially around credential access and admin
  operations — no dedicated audit-log table exists today.

## Next

- **Real per-user auth / RBAC.** Today's model is API-key-only
  (`DASHBOARD_API_KEY` / `ADMIN_API_KEY` / `PROJECT_API_KEYS`) — no
  accounts, sessions, or fine-grained roles. Annotation reviewer/admin
  roles exist conceptually but don't enforce project-level isolation.
  Needed before the dashboard can be shared outside a small trusted team.
- **Credential encryption scope + key rotation.** Only LLM-judge provider
  credentials are encrypted at rest (AES-256-GCM); `DATABASE_URL`, the
  admin key, and provider keys set via plain env vars are not. There is
  currently no rotation mechanism for `QWERY_EVAL_CREDENTIALS_KEY`.
- **Webhook signing.** Alert webhooks POST unsigned JSON today — add
  HMAC signing + replay protection.
- **Sandboxed repository-experiment execution.** Prepare/server/eval
  commands for git-ref experiments currently run as unsandboxed child
  processes — acceptable for trusted local use, not for untrusted input.

## Later

- **JSON-file mode parity.** Config-style features (monitors, alerts,
  adaptive metrics, annotations, LLM-judge integrations, red-team runs)
  require Postgres today — the zero-setup JSON-file mode only covers
  tracing and single-turn evaluation. Extending JSON-file support (or
  explicitly scoping it to "tracing + eval only") would make the local
  quick-start story more consistent.
- **Built-in retention scheduling.** `retention.worker.ts` is a one-shot
  cleanup intended to be cron-driven externally; an in-process scheduler
  would remove that operational dependency.
- **ClickHouse dedup consistency.** `ReplacingMergeTree` merges are not
  immediate, so analytics can briefly show duplicate rows after a write —
  worth reconciling if this becomes user-visible.
- **Reconcile minor metric-config inconsistencies** noted during the last
  documentation pass (e.g. few-shot example caps differing between the
  retuner's generation step and stored adaptive-metric versions).

## How to influence this roadmap

Open an issue on [Guepard-Corp/evals](https://github.com/Guepard-Corp/evals/issues)
— see [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow and
[SECURITY.md](SECURITY.md) if what you found is a vulnerability rather than
a feature request.
