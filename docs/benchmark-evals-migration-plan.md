# Benchmark Evals Migration Plan

## Goal

Move benchmark evaluations from "special scripts that happen to call the eval runner" into a **first-class part of the evaluation framework** so the team can:

1. list available benchmarks,
2. choose one benchmark and a variant/filter,
3. run it against a Qwery agent implementation,
4. store the run, scores, and benchmark metadata in the eval system,
5. compare benchmark runs over time from the same framework used for regular evals.

This plan is written for:

- `qwery-core`
- `semantic/qwery-core`
- `qwery-eval`

---

## Current State

### What already exists

- `BirdBenchmark` already lives in the eval SDK:
  - [bird-benchmark.ts](/C:/Users/Ahmed/test/qwery-core/packages/tracing-sdk/src/eval/benchmarks/bird/bird-benchmark.ts)
- The generic eval framework already supports:
  - dataset creation and example upload in [eval-runner.ts](/C:/Users/Ahmed/test/qwery-core/packages/tracing-sdk/src/eval/eval-runner.ts)
  - dataset abstraction in [eval-dataset.ts](/C:/Users/Ahmed/test/qwery-core/packages/tracing-sdk/src/eval/eval-dataset.ts)
  - backend run storage in [evaluation.ts](/C:/Users/Ahmed/test/qwery-eval/apps/ai-agent-eval/src/domain/evaluation.ts)
- The eval backend already stores benchmark metadata on a run:
  - migration in [20260402_benchmark_meta.sql](/C:/Users/Ahmed/test/qwery-eval/apps/ai-agent-eval/src/infrastructure/persistence/migrations/20260402_benchmark_meta.sql)
  - API wiring in [evaluation.controller.ts](/C:/Users/Ahmed/test/qwery-eval/apps/ai-agent-eval/src/infrastructure/http/evaluation.controller.ts)
- The UI already has a benchmark page backed by benchmark run APIs.

### What is still script-driven

- Benchmark selection is effectively hardcoded in script entrypoints under:
  - [evals-regression/suites/benchmarks](/C:/Users/Ahmed/test/qwery-core/packages/agent-factory-sdk/evals-regression/suites/benchmarks)
- Benchmark launch is coupled to process-local harnesses like:
  - [bird-single-turn-script-harness.ts](/C:/Users/Ahmed/test/qwery-core/packages/agent-factory-sdk/evals-regression/suites/_shared/bird-single-turn-script-harness.ts)
- Benchmark discovery lives in ad hoc CLI maps like:
  - [runner.mjs](/C:/Users/Ahmed/test/qwery-core/packages/agent-factory-sdk/evals-regression/runner.mjs)
- BIRD asset loading is still benchmark-specific and partially environment-driven:
  - [bird-loader.ts](/C:/Users/Ahmed/test/qwery-core/packages/tracing-sdk/src/eval/benchmarks/bird/bird-loader.ts)

### Main problems

1. **Benchmarks are not first-class domain objects.**
   The framework knows about datasets and runs, but not about "benchmark definitions", "benchmark variants", or "benchmark asset requirements".

2. **Execution is too tied to scripts.**
   The thing we run is a local script/harness, not a framework-managed benchmark run request.

3. **Backend support is metadata-only.**
   `benchmark_meta` exists, but the backend still thinks it is executing a normal eval run with extra JSON attached.

4. **The contract is BIRD-specific.**
   The backend schema currently validates `benchmarkId: "bird"` and specific BIRD fields only.

5. **Code is duplicated across repos.**
   Similar benchmark/eval code exists in:
   - `qwery-core`
   - `semantic/qwery-core`
   - `qwery-eval/packages/tracing-sdk`

6. **Asset handling is not framework-owned.**
   Today the benchmark still depends on downloaded files or DB roots passed through env vars, which makes it feel external to the framework even when scoring is integrated.

---

## Target Architecture

### Core idea

Treat a benchmark as a **framework-owned eval source type** with four explicit parts:

1. **Benchmark definition**
   Static metadata such as `benchmarkId`, name, supported variants, filters, required assets, supported scoring dimensions.

2. **Benchmark case provider**
   Expands a benchmark selection into concrete eval cases.

3. **Benchmark executor adapter**
   Knows how to run the selected agent host against one benchmark case.

4. **Benchmark scorer/result mapper**
   Computes benchmark-specific metrics and produces framework-native eval results.

### Desired user flow

1. User lists available benchmarks.
2. User chooses `benchmarkId`, split, difficulty, task subset, and target agent profile.
3. Framework resolves benchmark assets and cases.
4. Framework starts a benchmark run.
5. Backend stores run as a benchmark run, not just a generic eval run with patched metadata.
6. UI and CLI show overall score, benchmark-specific metrics, and per-case diagnostics.

### Recommended ownership

#### `qwery-eval`

Own the **benchmark run domain**, APIs, persistence, and UI.

#### `qwery-core/packages/tracing-sdk`

Own the **benchmark framework primitives**:

- benchmark definition types
- registry
- asset resolver contracts
- benchmark case expansion
- common benchmark client helpers

#### `qwery-core/packages/agent-factory-sdk` and `semantic/qwery-core/packages/agent-factory-sdk`

Own the **agent execution adapters**, not the benchmark definitions themselves.

This keeps benchmark logic in the eval framework and host-specific execution in the agent host.

---

## Recommended Source Of Truth

Before migrating behavior, fix repository ownership.

### Recommendation

- Make `qwery-eval/packages/tracing-sdk` the canonical eval SDK package.
- Stop evolving benchmark framework primitives independently inside both `qwery-core` and `semantic/qwery-core`.
- In `qwery-core` and `semantic/qwery-core`, keep only:
  - agent adapters,
  - benchmark-facing harness profiles,
  - optional local dev wrappers.

### Why

Right now the same concepts are spread across multiple copies, which will make any benchmark refactor drift immediately. If benchmark support becomes first-class, duplicate ownership will become the biggest maintenance cost.

---

## Migration Strategy

## Phase 0: Freeze Scope And Choose The Canonical Layer

### Outcome

One place owns benchmark framework code.

### Tasks

- Pick `qwery-eval/packages/tracing-sdk` or one shared package location as the canonical SDK.
- Mark duplicate benchmark framework files in `qwery-core` and `semantic/qwery-core` as temporary mirrors.
- Agree that new benchmark framework abstractions land only in the canonical SDK.

### Exit criteria

- Team can answer: "Where do benchmark framework types live?"

---

## Phase 1: Introduce First-Class Benchmark Domain Types

### Outcome

Benchmarks become framework concepts instead of script conventions.

### Add in the eval SDK

Create new abstractions under `packages/tracing-sdk/src/eval/benchmarks`, for example:

```ts
type BenchmarkId = string;

type BenchmarkSelection = {
  benchmarkId: BenchmarkId;
  variant?: string;
  filters?: Record<string, unknown>;
};

type BenchmarkDefinition = {
  id: BenchmarkId;
  title: string;
  description: string;
  supportedVariants: BenchmarkVariant[];
  assetSpec?: BenchmarkAssetSpec;
  listCases(selection: BenchmarkSelection): Promise<BenchmarkCase[]>;
  scoreCase(input: BenchmarkScoreInput): Promise<BenchmarkScore>;
};
```

### Important design choice

Do **not** model a benchmark as "just a dataset name".

A benchmark needs more structure than a normal dataset:

- asset requirements,
- variants/splits,
- benchmark-specific metrics,
- benchmark-specific metadata,
- benchmark-specific execution context.

### Exit criteria

- Framework can describe available benchmarks without referring to script files.

---

## Phase 2: Generalize The Backend From `benchmark_meta` To Benchmark Runs

### Outcome

The backend understands benchmark runs natively.

### Current limitation

`evaluation.controller.ts` currently validates BIRD-specific benchmark metadata only. That is a good bootstrap, but too narrow for a general benchmark framework.

### Changes

1. Replace BIRD-only benchmark metadata validation with a generic benchmark run payload:

```ts
type BenchmarkRunConfig = {
  benchmarkId: string;
  variant?: string;
  filters?: Record<string, unknown>;
  assetSnapshot?: Record<string, unknown>;
  agentProfileId: string;
};
```

2. Add a benchmark run creation route such as:

- `POST /evaluation/benchmarks/runs`

3. Store benchmark config as part of the run creation flow, not as a patch after the run starts.

4. Keep `benchmark_meta` or evolve it into:
- `benchmark_config`
- `benchmark_summary`

### Why this matters

Today the flow is:

- run generic eval
- patch benchmark meta later

Target flow should be:

- create benchmark run
- backend knows it is a benchmark run from the start

### Exit criteria

- A benchmark run can be created without calling a special post-run metadata patch endpoint.

---

## Phase 3: Convert BIRD Into A Real Benchmark Provider

### Outcome

BIRD becomes the first proper benchmark implementation on the new abstraction.

### Refactor BIRD into these parts

1. **Definition**
   Metadata, supported splits, difficulty filters, benchmark-level descriptions.

2. **Asset resolver**
   Resolves local cache, downloaded JSON, and DB files through a framework contract.

3. **Case provider**
   Expands selection into framework-native eval cases.

4. **Scorer**
   Keeps the existing SQL and execution scoring logic, but behind a generic benchmark scoring interface.

### Important rule

It is okay for benchmark assets to still be downloaded or cached locally.

The change is not "never use downloaded files again".

The change is:

- the framework owns the asset lifecycle,
- the user selects a benchmark, not a script,
- the benchmark provider resolves assets behind the scenes.

### Good target behavior

```ts
const run = await benchmarkClient.startRun({
  benchmarkId: 'bird',
  variant: 'mini_dev_sqlite',
  filters: { difficulty: ['simple', 'moderate'] },
  agentProfileId: 'qwery-semantic-sql',
});
```

### Exit criteria

- BIRD can be launched through a benchmark run API without importing a suite script.

---

## Phase 4: Move Execution Logic Behind Agent Profiles

### Outcome

Benchmark execution is selected by framework-managed agent profiles instead of local harness scripts.

### Current state

The BIRD suite currently injects a function that wraps a local script harness. That is useful for experimentation, but not a clean long-term framework contract.

### Target abstraction

Define an `AgentProfile` or `BenchmarkAgentAdapter` concept in the host repos.

Example:

```ts
type BenchmarkAgentAdapter = {
  id: string;
  benchmarkId: string;
  runCase(input: BenchmarkCaseExecutionInput): Promise<BenchmarkAgentOutput>;
};
```

### Suggested profiles

- `qwery-core/basic-sql`
- `semantic-qwery/sql-agent`
- `semantic-qwery/sql-agent-with-evidence`

### Repo responsibilities

- `qwery-core`: register adapters for standard Qwery agent runs.
- `semantic/qwery-core`: register adapters for semantic query workflows.
- `qwery-eval`: never owns agent logic; it only references `agentProfileId`.

### Exit criteria

- Benchmark selection and agent selection are both explicit framework inputs.

---

## Phase 5: Add Benchmark Registry APIs And UI

### Outcome

Users can choose a benchmark from the framework.

### New backend capabilities

- `GET /evaluation/benchmarks`
- `GET /evaluation/benchmarks/:benchmarkId`
- `POST /evaluation/benchmarks/runs`
- `GET /evaluation/benchmarks/runs`
- `GET /evaluation/benchmarks/runs/:runId`

### UI behavior

Benchmark page should support:

1. list benchmark definitions,
2. show variants and filters,
3. choose agent profile,
4. start run,
5. inspect overall and per-case scores.

### CLI behavior

Add a thin CLI entrypoint that calls the same benchmark APIs instead of directly calling suite scripts.

Example:

```bash
pnpm eval:benchmark --benchmark bird --variant mini_dev_sqlite --agent semantic-qwery/sql-agent
```

### Exit criteria

- A user can choose a benchmark without knowing the script path.

---

## Phase 6: Unify Dataset And Benchmark Storage Strategy

### Outcome

Benchmarks fit cleanly into the existing eval storage model.

### Recommendation

Do not replace datasets. Build benchmarks on top of them.

Use this model:

- **Benchmark definition**: framework-level metadata
- **Expanded benchmark cases**: stored as dataset examples for reproducibility
- **Benchmark run config**: stored on the run
- **Benchmark summary**: stored on the run or derived from results

### Why this is the right compromise

- You keep the existing dataset/result storage model.
- You gain benchmark-specific discovery and execution.
- You avoid inventing a second incompatible results system.

### Practical rule

When a benchmark run starts:

1. resolve benchmark definition,
2. expand cases,
3. create or resolve a dataset snapshot for that exact benchmark selection,
4. execute through the existing eval run pipeline,
5. attach benchmark run config and summary.

### Exit criteria

- Benchmark results and standard eval results share the same scoring/result infrastructure.

---

## Phase 7: Remove Script-Only Entry Points From The Critical Path

### Outcome

Scripts become wrappers, not the system of record.

### Keep temporarily

- existing `evals-regression/suites/benchmarks/*.ts` files as compatibility wrappers

### Change them to do

- resolve benchmark definition
- call the benchmark run API or SDK benchmark launcher
- print run URL / summary

### Then deprecate

- hardcoded benchmark maps in `runner.mjs`
- harness-specific benchmark selection logic
- BIRD-only metadata patch workflows

### Exit criteria

- Deleting a suite wrapper would not remove benchmark support from the platform.

---

## Concrete Repo-By-Repo Plan

## `qwery-eval`

### Add

- benchmark definition listing API
- benchmark run creation API
- generic benchmark run config schema
- benchmark run summary persistence
- UI launch flow for benchmark selection

### Change

- replace BIRD-only benchmark metadata schema
- stop treating benchmark support as a post-run patch

### Keep

- existing run/results tables and scoring flow where possible

---

## `qwery-core`

### Add

- benchmark agent adapter registry
- adapter for SQL benchmark execution
- optional CLI wrapper that calls the shared benchmark launcher

### Move out of scripts

- benchmark selection logic
- benchmark profile selection logic

### Keep only as wrappers

- `evals-regression/suites/benchmarks/*.ts`

---

## `semantic/qwery-core`

### Add

- semantic benchmark agent adapters
- benchmark-aware execution context for ontology/query workflows

### Important rule

Do not fork benchmark framework types here.

Consume the shared benchmark contracts and implement only semantic-specific execution behavior.

---

## Suggested Implementation Order

1. Canonicalize the eval SDK ownership.
2. Introduce benchmark domain types and registry.
3. Generalize backend benchmark metadata from BIRD-only to generic.
4. Convert BIRD to the new provider model.
5. Add benchmark run creation API.
6. Add agent profile/adapters in `qwery-core` and `semantic/qwery-core`.
7. Update UI and CLI to launch benchmark runs by selection.
8. Turn old scripts into thin wrappers.
9. Remove duplicate/legacy benchmark plumbing.

---

## Risks And Mitigations

### Risk: asset resolution stays brittle

Mitigation:

- add explicit benchmark asset manifests,
- cache paths and checksums,
- fail early with clear "missing asset" diagnostics.

### Risk: semantic and core hosts drift again

Mitigation:

- keep benchmark contracts in one package,
- implement host-specific adapters only.

### Risk: backend becomes too benchmark-specific again

Mitigation:

- store generic benchmark config,
- keep benchmark scoring provider-specific in the SDK.

### Risk: reproducibility is lost

Mitigation:

- store benchmark selection, asset snapshot, and expanded dataset snapshot on each run.

---

## Acceptance Criteria

The migration is complete when all of the following are true:

1. A benchmark can be listed and selected through framework APIs/UI.
2. A benchmark run can be created without importing a benchmark suite script.
3. The selected benchmark resolves its own assets through framework contracts.
4. The selected agent host is chosen through an adapter/profile, not by editing a script.
5. Results and scores are stored in the same eval framework as normal evals.
6. BIRD-specific code is an implementation of the benchmark framework, not the framework itself.
7. `semantic/qwery-core` and `qwery-core` do not maintain separate benchmark framework contracts.

---

## Recommended First Slice

The best first vertical slice is:

1. introduce generic benchmark definition types,
2. generalize backend benchmark metadata,
3. convert only BIRD,
4. expose one benchmark run launch path from the UI or CLI,
5. support two agent profiles:
   - one `qwery-core` SQL profile,
   - one `semantic/qwery-core` SQL profile.

This is small enough to deliver quickly and strong enough to prove the architecture before migrating other benchmarks.

---

## Final Recommendation

Do **not** try to eliminate benchmark assets or local DB files first. That is a secondary concern.

The main migration should be:

- from **script-selected benchmark execution**
- to **framework-selected benchmark execution**

If you make that shift first, the benchmark data source can still be local, cached, downloaded, or remote, but it will finally be owned by the eval framework instead of by one-off scripts.
