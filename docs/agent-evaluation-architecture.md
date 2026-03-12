## Agent Evaluation Architecture (qwery-core + evals)

This document explains:

- **What** the evaluation system does.
- **How** `qwery-core` (agent host) and `evals` (this project) fit together.
- **How** other apps attach to it.
- **What is missing for a production, multi-user, multi-agent setup.**

The core idea:

- **Agent hosts** (starting with `qwery-core`) run agents and talk to users.
- **`evals`** is a **separate service** whose only job is to **ingest interactions, evaluate them, and store metrics over time**.

---

## 1. Components and responsibilities

### Agent hosts (e.g. `qwery-core`)

- Run agents that talk to users (web, API, CLI, etc.).
- Call model backends and tools.
- After each agent reply (or a sampled subset), they:
  - Build an **Interaction** object (one turn + metadata).
  - Send it asynchronously to the **evals service** via a small **Eval Client** library.

**Important:** agent hosts do **not** implement evaluation logic. They only emit structured events.

### `evals` service (this repo)

- Receives Interaction events from multiple apps (including `qwery-core`).
- Stores them in an **interactions store**.
- Schedules **evaluation jobs**.
- Uses **rubrics** (per `task_type`) plus **judge LLMs and heuristics** to score interactions.
- Stores scores in an **interaction_evals** store.
- Exposes data to dashboards, alerts, and CI/CD.

**Important:** `evals` is designed to be **multi-app** and **multi-tenant** from day one.

---

## 2. Core concepts

- **Interaction**
  - One turn of conversation: “user message → agent reply”.
  - Includes metadata: which agent, which model, environment, task type, timing, tokens, etc.
  - Emitted by `qwery-core` and any other host apps.

- **Rubric**
  - Configuration for **what to score** for a given `task_type`.
  - Examples of metrics: `correctness`, `helpfulness`, `safety`, `graph_quality`, `formatting_mermaid`.
  - Defines judge prompts, JSON schema, and judge model choice.

- **InteractionEval**
  - One or more metric scores for a single Interaction under a specific rubric.
  - Example: for one Interaction, store `correctness` = 0.85, `helpfulness` = 0.9, `safety` = 1.0, plus rationale.

- **Eval run**
  - A batch of evaluations (optional concept).
  - Examples:
    - “All prod interactions from day X”.
    - “Offline dataset run for candidate model Y”.

---

## 3. Logical data model

### Interaction (input from agent hosts)

Minimal recommended fields for a single event:

- **Identity**
  - `event_id`: UUID.
  - `timestamp`: ISO 8601 string.
  - `schema_version`: for forward compatibility.

- **Tenant / app / agent**
  - `tenant_id`: org / customer id (or `null` for single-tenant).
  - `app`: emitting application name (for example, `qwery-core-web`).
  - `env`: `prod`, `staging`, `dev`.
  - `agent_name`: logical agent (for example, `support-assistant`, `code-helper`).
  - `agent_version`: agent code version / build id.

- **Model**
  - `model_name`: for example, `gpt-5.1`.
  - `model_version`: provider-specific or your own alias.

- **Conversation / task**
  - `session_id`: conversation or trace id.
  - `turn_index`: integer index in the session.
  - `task_type`: high-level scenario (for example, `code_help`, `doc_search`, `graph_generation`).

- **Input**
  - `user_message`: text from the user for this turn.
  - `context_snippet`: optional truncated context (documents, history, code).
  - `tools_used`: array of tool names.
  - `tool_calls`: lightweight metadata such as:
    - tool name,
    - status (`ok` or `error`),
    - `latency_ms`.

- **Output**
  - `assistant_message`: full agent reply.
  - `latency_ms`: end-to-end latency for the turn.
  - `tokens_prompt`, `tokens_completion`: token usage if available.
  - `finish_reason`: `stop`, `length`, `error`, etc.

- **Labels (for slicing and analysis)**
  - `entrypoint`: `web`, `api`, `slack`, etc.
  - `customer_tier`: `free`, `pro`, `enterprise`.
  - `feature_flags`: list of active flag keys.
  - `scenario_id`: A/B test, scripted flow, or experiment id.

- **Meta**
  - `redaction_version`: which redaction / PII policy was applied.
  - `sampled`: boolean, whether this event was kept after sampling.

In `evals` these live in an **`interactions`** table (or collection), with:

- Indexed columns for filtering (env, tenant_id, agent_name, model_name, task_type, timestamp).
- Raw JSON payload for full details.

### InteractionEval (output from eval workers)

For each Interaction, `evals` may store one or more metrics:

- **Keys**
  - `interaction_id` or `event_id`.
  - `metric_name` (for example, `correctness`, `helpfulness`, `safety`, `formatting_mermaid`).
  - `rubric_id`: which rubric definition was used.
  - `rubric_version`: to track rubric evolution.
  - `judge_model`: which judge LLM (and version) was used.
  - Optional `eval_run_id`: to group by offline runs or special campaigns.

- **Values**
  - `score`: numeric value (0–1, 1–5, etc., defined per metric).
  - `label`: optional discrete label (for example, `pass`, `fail`, `bad_format`).
  - `reason`: short natural language rationale from the judge.
  - `details`: JSON with any extra info (flags, structured breakdown).
  - `created_at`: timestamp of evaluation.

These rows live in an **`interaction_evals`** table in the `evals` service.

---

## 4. How an agent host attaches to evals

### 4.1 Eval Client in the host (e.g. `qwery-core`)

Each agent host implements a small **Eval Client**:

- API shape (example):
  - `sendInteractions(events: Interaction[]): Promise<void>`
- Behaviour:
  - Serialize `Interaction[]` to JSON.
  - Call `POST /ingest-interactions` on the evals service.
  - Use short timeouts and **fire-and-forget semantics**:
    - Errors are logged, not propagated to the user path.
  - Optionally batch and retry with backoff in the background.

### 4.2 When to emit interactions

In the agent orchestration layer:

- After each agent reply, or on a **sampled subset** of turns:
  - Collect:
    - user message,
    - agent response,
    - tools used,
    - timings,
    - token usage,
    - versioning tags (agent / model versions),
    - tenant / app / environment / labels.
  - Construct an **Interaction** object.
  - Pass it to the Eval Client.

Constraints:

- Never block user latency on evaluation.
- If the evals service is down or slow:
  - Drop or buffer events within a strict cap.
  - Do not affect user responses.

### 4.3 What stays out of the host

- Agent hosts should **not**:
  - Implement judge prompts or scoring logic.
  - Call judge LLMs directly for evaluation.
  - Hard-code rubrics.

All evaluation logic (prompts, rubrics, thresholds) lives in **`evals`** so it can be changed centrally.

---

## 5. Evaluation flow inside evals

### 5.1 Ingestion

`evals` exposes:

- `POST /ingest-interactions`
  - Body: `{ "events": [ Interaction, ... ] }`

Responsibilities:

- Validate schema (basic field and size checks).
- Enforce rate and size limits.
- Attach or verify `tenant_id` and app-level auth.
- Persist each Interaction into `interactions`.

### 5.2 Scheduling and queueing

- Background process or scheduler:
  - Selects new interactions to evaluate:
    - Typically `env = 'prod'`.
    - Optionally restricted to certain `task_type` or tenants.
    - Possibly subject to additional sampling (for cost control).
  - Enqueues evaluation jobs:
    - Each job references `interaction_id` and `task_type`.

### 5.3 LLM-as-judge online evals (env + smoke tests)

Required env vars for the `apps/ai-agent-eval` service:

- Core:
  - `DATABASE_URL`: Postgres URL (same DB used for `interactions` / `interaction_evals`).
  - `INTERACTION_EVAL_ENVS`: comma-separated envs to evaluate, for example `prod,staging`.
- Judge backend (pick **one** of):
  - HTTP judge:
    - `JUDGE_API_URL`: base URL of external judge API.
    - `JUDGE_API_KEY`: optional bearer token for that API.
  - Azure judge:
    - `AZURE_API_KEY`: Azure OpenAI key.
    - `AZURE_RESOURCE_NAME`: Azure resource name (for example, `guepard-agent-rs`).
    - `AZURE_OPENAI_DEPLOYMENT`: deployment name (for example, `gpt-5.2-chat`).
    - `AZURE_API_VERSION`: API version string that works for that deployment.
- Optional tuning (Azure only, enable only if your model supports them):
  - `JUDGE_TEMPERATURE`
  - `JUDGE_TOP_P`
  - `JUDGE_SEED`
  - `JUDGE_RESPONSE_FORMAT` (set to `json_object` to request JSON-formatted answers).

Dev-only reset helper (to clear online eval data before a new test run):

- Script (inside `apps/ai-agent-eval`):
  - `pnpm db:reset-online-evals`
- Effect:
  - Runs `TRUNCATE interaction_evals, interactions RESTART IDENTITY CASCADE;` against `DATABASE_URL`.
  - **Never** run this in production; it wipes all online interactions + evals.

Smoke test sequence for LLM-as-judge:

1. Ensure `apps/ai-agent-eval/.env` has:
   - correct `DATABASE_URL` (points to a DB you are happy to wipe for tests),
   - `INTERACTION_EVAL_ENVS=prod` (or includes the env you will send),
   - either HTTP judge vars or Azure judge vars wired exactly like your main agent host.
2. Reset online eval data (optional but recommended for tests):
   - `pnpm --filter ai-agent-eval db:reset-online-evals`
3. Start the eval API and judge worker:
   - `pnpm --filter ai-agent-eval dev`
   - `pnpm --filter ai-agent-eval worker:judge`
4. POST a realistic interaction for a rubric-backed `task_type` (for example, `code_help`):
   - `POST http://localhost:4097/interactions/ingest-interactions` with:
     - `env: "prod"` (or one of `INTERACTION_EVAL_ENVS`),
     - payload containing `user_message` and `assistant_message` fields expected by the rubric.
5. Wait a few seconds for the worker to process.
6. Verify results:
   - Query DB: check that `interaction_evals` now has rows for that `interaction_id` and all rubric metrics.
   - Or use the LLM Judge UI (`/llm-judge`) to confirm scores and reasons are visible.

Troubleshooting Azure judge:

- If the worker logs `Azure judge request failed with status 400`:
  - Reuse the **same** `AZURE_*` values that work in your main agent host.
  - Manually run a `curl` against:
    - `https://${AZURE_RESOURCE_NAME}.openai.azure.com/openai/deployments/${AZURE_OPENAI_DEPLOYMENT}/chat/completions?api-version=${AZURE_API_VERSION}`
  - Once that returns `200 OK` with a normal completion, copy the exact env combo into `apps/ai-agent-eval/.env`.


### 5.3 Rubrics

Rubrics are defined in this repo (JSON/YAML or code), keyed by `task_type`:

- Which metrics to compute (names, scales, thresholds).
- Judge prompt templates (including what context to show).
- JSON schema / expected output format from the judge LLM.
- Which judge models to use (cheap vs strong).

Examples of `task_type`:

- `code_help`
- `doc_search`
- `graph_generation`
- `data_answering`
- `sql_assistant`

### 5.4 Judge workers

Eval workers in `evals`:

- Pop jobs from the queue.
- Load the Interaction from `interactions`.
- Look up the rubric for the `task_type`.
- Build one or more judge LLM calls according to the rubric.
- Call judge models and parse strict JSON responses.
- Optionally run cheap heuristics:
  - Check for presence of ```mermaid for formatting.
  - Basic safety and length checks.
- Write metric rows into `interaction_evals`.

Result: for each Interaction, you get one or more **InteractionEval** rows.

---

## 6. Phased implementation plan

You can implement this in phases; each phase is useful on its own.

### Phase 1 – Interaction schema + ingest API (in `evals`)

**Goal:** `evals` can **accept and store** Interaction events.

- Define the Interaction type and JSON schema.
- Implement the `interactions` table.
- Implement `POST /ingest-interactions`:
  - Validates and writes to `interactions`.
- No scoring yet, just storage.

**Result:** any app (including `qwery-core`) can send interactions to `evals`.

### Phase 2 – Eval Client + instrumentation (in hosts)

**Goal:** real agents emit Interactions to `evals` without impacting UX.

- Build an Eval Client library in `qwery-core` (and shareable for other apps).
- Instrument agents:
  - After each reply (or a sample), send Interaction via the client.
  - Add basic PII redaction (hash or drop emails, names, etc.).
  - Add sampling (for example, evaluate 10–50% of turns depending on cost).

**Result:** `evals` receives real production traffic with rich metadata.

### Phase 3 – Rubrics + judge workers (in `evals`)

**Goal:** turn stored interactions into scores.

- Define rubrics per `task_type`.
- Implement a queue or scheduler over `interactions`.
- Implement judge workers:
  - Fetch Interaction.
  - Apply rubric.
  - Call judge LLMs and heuristics.
  - Store results in `interaction_evals`.

**Result:** automatic, continuous evaluation for selected tasks and tenants.

### Phase 4 – Dashboards, alerts, and CI/CD hooks

**Goal:** make eval results visible and actionable.

- Build views on top of `interaction_evals`:
  - Average scores by agent, model, task_type, tenant_id, env, time bucket.
- Dashboards:
  - Quality over time per agent or model.
  - Per-task breakdown (for example, `graph_generation` correctness trend).
  - Outlier lists (recent low-score examples).
- Alerts:
  - Threshold and regression-based rules.
- CI/CD:
  - Simple scripts or jobs that:
    - Look at recent evals for a candidate `model_version` or `agent_version`.
    - Block rollout if key metrics are below target.

### Phase 5 – Hardening for production scale

**Goal:** make the system safe, reliable, and ready for many apps and tenants.

- **Auth and multi-tenant support**
  - Auth for `POST /ingest-interactions` (API keys or service accounts).
  - Conventions for `tenant_id`, `app`, `agent_name`.
  - Ability to scope dashboards and alerts by tenant or app.

- **PII and retention**
  - Clear rules for what can be stored.
  - Automatic hashing or removal of PII fields.
  - Retention policies for raw messages vs scores.

- **Backpressure and reliability**
  - Queue with retries and a dead-letter path for bad events.
  - Rate limits and simple abuse protection on ingest.
  - Health metrics for queue depth, worker errors, judge errors.

- **Config and schema evolution**
  - Rubrics and prompts versioned in git.
  - Changes validated in CI.
  - Strategy for evolving Interaction schema without breaking clients.

**Result:** the evaluation system is safe, robust, and ready for many teams and use cases.

---

## 7. End-to-end flow (single diagram)

```mermaid
flowchart TD
  subgraph QCore["Agent Hosts (e.g. qwery-core)"]
    U["Users (many tenants)"]
    APP1["App A\n(qwery-core web/api)"]
    APP2["App B\n(other host app)"]
    ORCH["Agent orchestrators\n(multiple agents)"]
    EVCLIENT["Eval Client Lib\n(fire-and-forget)"]
  end

  subgraph EVALS["evals Service\n(/home/guepard/work/evals)"]
    AUTH["Auth & multi-tenant\n(API keys, tenant_id)"]
    ING["POST /ingest-interactions"]
    INT["Interactions Store\n(Interaction rows)"]
    Q["Eval Queue / Scheduler"]
    RUB["Rubric Configs\nper task_type"]
    JUDGE["Judge Workers\nLLM + heuristics"]
    IEVAL["InteractionEvals Store\n(metric rows)"]
  end

  subgraph PROD_FEATURES["Consumers"]
    DASH["Dashboards / BI\nper app/agent/tenant"]
    ALERT["Alerts & SLOs\nquality regressions"]
    CI["CI/CD Gates\nblock bad models"]
  end

  U --> APP1
  U --> APP2
  APP1 --> ORCH
  APP2 --> ORCH
  ORCH --> EVCLIENT
  EVCLIENT --> AUTH --> ING
  ING --> INT
  INT --> Q --> JUDGE --> IEVAL
  RUB --> JUDGE
  IEVAL --> DASH
  IEVAL --> ALERT
  IEVAL --> CI

  classDef main fill:#020617,stroke:#1f2937,color:#e5e7eb;
  classDef accent fill:#0f766e,stroke:#22c55e,color:#ecfeff;
  class QCore,EVALS,PROD_FEATURES main;
  class EVCLIENT,AUTH,ING,INT,Q,RUB,JUDGE,IEVAL accent;
```

