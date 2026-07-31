import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve("qwery-eval");
const outDir = path.join(repoRoot, "docs", "reports");
const outFile = path.join(outDir, "qwery_eval_functionality_report.tex");

function read(rel) {
  return fs.readFileSync(path.join(repoRoot, rel), "utf8");
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return [full];
  });
}

function esc(text) {
  return String(text)
    .replaceAll("\\", "\\textbackslash{}")
    .replaceAll("&", "\\&")
    .replaceAll("%", "\\%")
    .replaceAll("$", "\\$")
    .replaceAll("#", "\\#")
    .replaceAll("_", "\\_")
    .replaceAll("{", "\\{")
    .replaceAll("}", "\\}")
    .replaceAll("~", "\\textasciitilde{}")
    .replaceAll("^", "\\textasciicircum{}");
}

function texPath(rel) {
  return esc(rel.replaceAll("\\", "/"));
}

function snippet(rel, start, end) {
  const lines = read(rel).split(/\r?\n/);
  return lines
    .slice(start - 1, end)
    .join("\n")
    .replace(/[^\x00-\x7F]/g, "-");
}

function countEndpoints() {
  const sourceRoot = path.join(repoRoot, "apps", "ai-agent-eval", "src");
  const controllers = walk(sourceRoot).filter((file) => file.endsWith(".controller.ts"));
  const counts = {};
  let total = 0;
  for (const file of controllers) {
    const text = fs.readFileSync(file, "utf8");
    const count = [...text.matchAll(/\b(app|llmJudge|conversations)\.(get|post|put|delete|patch)\s*\(/g)].length;
    counts[path.basename(file)] = count;
    total += count;
  }
  return { counts, total, controllers: controllers.length };
}

function sourceCounts() {
  const tsLike = walk(repoRoot).filter((file) =>
    /\.(ts|tsx|feature|md)$/.test(file) && !file.includes(`${path.sep}node_modules${path.sep}`),
  );
  return {
    backend: tsLike.filter((file) => file.includes(`${path.sep}apps${path.sep}ai-agent-eval${path.sep}src${path.sep}`)).length,
    ui: tsLike.filter((file) => file.includes(`${path.sep}apps${path.sep}ai-agent-eval-ui${path.sep}`)).length,
    sdk: tsLike.filter((file) => file.includes(`${path.sep}packages${path.sep}tracing-sdk${path.sep}src${path.sep}`)).length,
    pySdk: tsLike.filter((file) => file.includes(`${path.sep}packages${path.sep}tracing-sdk-python${path.sep}`)).length,
    specs: tsLike.filter((file) => file.includes(`${path.sep}specs${path.sep}`)).length,
  };
}

const endpointAudit = countEndpoints();
const moduleCounts = sourceCounts();

const endpointRows = Object.entries(endpointAudit.counts)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 12)
  .map(([name, count]) => `${esc(name)} & ${count} \\\\`)
  .join("\n");

const endpointCoordinates = Object.entries(endpointAudit.counts)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 10)
  .map(([name, count]) => `(${esc(name.replace(".controller.ts", ""))},${count})`)
  .join(" ");

const moduleCoordinates = Object.entries(moduleCounts)
  .map(([name, count]) => `(${esc(name)},${count})`)
  .join(" ");

const metricRegistrySnippet = snippet("apps/ai-agent-eval/src/domain/registries/metric.registry.ts", 3, 67);
const metricRouterSnippet = snippet("apps/ai-agent-eval/src/application/metric-router.ts", 82, 159);
const inlineEvalSnippet = snippet("apps/ai-agent-eval/src/application/use-cases/execute-evaluation-inline.use-case.ts", 93, 188);
const sdkTypesSnippet = snippet("packages/tracing-sdk/src/eval/types.ts", 1, 63);
const tracingSdkSnippet = snippet("packages/tracing-sdk/src/core/tracing-sdk.ts", 1, 96);
const redTeamSnippet = snippet("packages/tracing-sdk/src/eval/red-team/runner.ts", 1, 92);
const syntheticSnippet = snippet("packages/tracing-sdk/src/eval/synthetic/pipeline.ts", 1, 92);
const promptOptSnippet = snippet("packages/tracing-sdk/src/eval/prompt-optimizer/prompt-optimizer.ts", 1, 88);

const pages = [
  {
    title: "Executive Summary",
    body: `
Qwery Eval is a self-contained observability and evaluation platform for AI-agent systems. The repository covers three adjacent responsibilities: trace collection, offline evaluation, and live quality management. Its backend receives traces, OpenTelemetry payloads, interaction events, datasets, benchmark imports, annotation events, alert rules, monitor definitions, and LLM judge configuration. Its SDK lets agent projects submit traces, run single-turn and conversation eval suites, import benchmark datasets, generate synthetic cases, run red-team probes, and optimize prompts. Its UI surfaces traces, datasets, experiments, test runs, online monitors, red-team runs, annotation queues, and adaptive metrics.

This report explains the functionality covered by the eval system from code and in-repo documentation. It distinguishes core implemented behavior from declared product surfaces. The measured backend surface contains \\textbf{${endpointAudit.controllers} controllers} and approximately \\textbf{${endpointAudit.total} route handlers}. The TypeScript SDK source contains \\textbf{${moduleCounts.sdk} source files} covering tracing, suite execution, benchmark loading, red-team orchestration, synthetic data, and prompt optimization.

The system is best understood as a quality-control plane around agent applications. Agent hosts emit structured evidence. The eval service enriches and scores that evidence. Dashboards, monitors, alerts, and human annotation workflows convert scores into decisions. The resulting design supports local JSON storage, PostgreSQL, ClickHouse telemetry, asynchronous workers, code metrics, LLM-as-judge metrics, benchmark datasets, and CLHF-style feedback loops.
`,
  },
  {
    title: "Reading Map",
    body: `
The report is organized around user-visible functionality rather than file names. Sections 3 through 8 cover observability and trace ingestion. Sections 9 through 17 cover datasets, offline runs, metrics, LLM judging, and benchmark imports. Sections 18 through 24 cover online monitors, alerts, red-team tests, simulations, adaptive metrics, annotation, and no-code pipelines. Sections 25 through 30 cover the SDK, integration flow, storage, background workers, and verification risks. Appendices provide endpoint coverage, code snippets, and a terminology glossary.

The main source materials are \\texttt{README.md}, \\texttt{docs/agent-evaluation-architecture.md}, \\texttt{integration-of-eval-framework.md}, backend controllers under \\texttt{apps/ai-agent-eval/src/infrastructure/http}, application use cases under \\texttt{apps/ai-agent-eval/src/application}, and SDK modules under \\texttt{packages/tracing-sdk/src/eval}.

The scope of this report is functionality covered by the eval codebase. It is not a product-market overview and it does not assume external services beyond what the repository names explicitly: Bun/Hono, PostgreSQL, ClickHouse, JSON file storage, OTLP, and optional LLM judge providers.
`,
  },
  {
    title: "System Architecture",
    body: `
Qwery Eval follows a decoupled architecture. Agent applications call a tracing or eval client. The backend persists evidence and results. Workers execute asynchronous scoring. The UI consumes dashboard APIs. This separation is central: agent hosts should not embed judge prompts, scoring logic, rubric resolution, or dashboard aggregation.

\\begin{figure}[H]
\\centering
\\begin{tikzpicture}[node distance=1.6cm, every node/.style={font=\\small}]
\\node[draw, rounded corners, fill=blue!8, minimum width=3.2cm, minimum height=.8cm] (agent) {Agent Host};
\\node[draw, rounded corners, fill=teal!8, right=of agent, minimum width=3.2cm, minimum height=.8cm] (sdk) {Tracing / Eval SDK};
\\node[draw, rounded corners, fill=orange!10, right=of sdk, minimum width=3.2cm, minimum height=.8cm] (api) {ai-agent-eval API};
\\node[draw, rounded corners, fill=gray!10, below=of api, minimum width=3.2cm, minimum height=.8cm] (store) {JSON / Postgres / ClickHouse};
\\node[draw, rounded corners, fill=purple!8, right=of api, minimum width=3.2cm, minimum height=.8cm] (worker) {Queue Workers};
\\node[draw, rounded corners, fill=green!8, below=of worker, minimum width=3.2cm, minimum height=.8cm] (ui) {Dashboard UI};
\\draw[-Latex] (agent) -- (sdk);
\\draw[-Latex] (sdk) -- node[above]{traces, runs, results} (api);
\\draw[-Latex] (api) -- (store);
\\draw[-Latex] (api) -- (worker);
\\draw[-Latex] (worker) -- (store);
\\draw[-Latex] (store) -- (ui);
\\draw[-Latex] (api) -- (ui);
\\end{tikzpicture}
\\caption{High-level flow from agent evidence to stored evaluations and dashboards.}
\\end{figure}

The same architecture supports online and offline evals. A live chat request becomes a trace; a benchmark suite becomes a dataset and run; an online monitor evaluates a stream of traces; a red-team run becomes a scenario-scored conversation. In all cases, the platform stores raw evidence beside normalized metric results.
`,
  },
  {
    title: "Implemented Surface Area",
    body: `
The backend route surface is large because Qwery Eval covers observability, library management, experimentation, annotation, alerting, and simulation. The following measured counts are static source counts from controller route registrations, not a guarantee of every runtime path under every feature flag.

\\begin{figure}[H]
\\centering
\\begin{tikzpicture}
\\begin{axis}[
  ybar,
  width=.95\\linewidth,
  height=8cm,
  symbolic x coords={${Object.entries(endpointAudit.counts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([n]) => esc(n.replace(".controller.ts", ""))).join(",")}},
  xtick=data,
  x tick label style={rotate=50, anchor=east, font=\\scriptsize},
  ylabel={Route handlers},
  nodes near coords,
  nodes near coords align={vertical},
  bar width=8pt,
  ymin=0
]
\\addplot coordinates {${endpointCoordinates}};
\\end{axis}
\\end{tikzpicture}
\\caption{Largest backend controller route surfaces.}
\\end{figure}

\\begin{table}[H]
\\centering
\\small
\\begin{tabular}{lr}
\\toprule
Controller & Approx. route handlers \\\\
\\midrule
${endpointRows}
\\bottomrule
\\end{tabular}
\\caption{Top backend controllers by route-handler count.}
\\end{table}
`,
  },
  {
    title: "Source Module Distribution",
    body: `
The source distribution reflects a product that is both a service and a developer SDK. The UI dominates raw file count because it includes dashboard screens and application components. The backend concentrates scoring, persistence, ingestion, and worker-facing use cases. The SDK is smaller but functionally dense: it is the developer-facing path into eval suites, benchmarks, synthetic data, and prompt optimization.

\\begin{figure}[H]
\\centering
\\begin{tikzpicture}
\\begin{axis}[
  ybar,
  width=.85\\linewidth,
  height=7cm,
  symbolic x coords={backend,ui,sdk,pySdk,specs},
  xtick=data,
  ylabel={Source-like files},
  nodes near coords,
  bar width=18pt,
  ymin=0
]
\\addplot coordinates {${moduleCoordinates}};
\\end{axis}
\\end{tikzpicture}
\\caption{Static source-like file counts excluding node modules.}
\\end{figure}

Because UI file count is high, architectural review should not infer backend complexity from raw repository size alone. The most consequential evaluation behavior lives in use cases, registries, route controllers, persistence stores, and SDK runners.
`,
  },
  {
    title: "Trace Ingestion",
    body: `
Trace ingestion is the first major functionality. The TypeScript SDK starts traces, buffers steps, and flushes data to the backend. The backend exposes trace creation, listing, retrieval, step append, completion, and failure paths. This lets an agent host capture a request as a trace with nested evidence such as LLM calls, tools, retrievers, costs, token usage, and latency.

The implementation goal is fail-silent instrumentation: tracing must never break the user path. That design appears in the documented integration flow, where the SDK is configured with background flushing, queue limits, retries, and shutdown draining.

Trace records are later used by the dashboard, dataset creation from traces, online monitors, trace evaluation, annotations, adaptive metrics, and alerting. This makes traces the durable evidence layer below multiple evaluation workflows.
`,
  },
  {
    title: "SDK Trace Session",
    body: `
The SDK wraps trace lifecycle and background delivery. A developer starts a trace, records steps, completes or fails the trace, and lets the flush worker deliver queued events. The design provides two important guarantees: instrumentation code remains small in agent hosts, and network failures can be contained inside the SDK.

\\begin{lstlisting}[language=TypeScript,caption={Tracing SDK lifecycle excerpt from packages/tracing-sdk/src/core/tracing-sdk.ts}]
${tracingSdkSnippet}
\\end{lstlisting}

The report treats this as functionality coverage because it is not just infrastructure. It determines what evidence evals can score: without trace sessions, there are no span-level latency metrics, tool-call metrics, cost metrics, or trace-derived datasets.
`,
  },
  {
    title: "Dashboard And Observability",
    body: `
Dashboard functionality appears in the backend controller and the UI types/components. It covers overview metrics, traces, project-scoped observability pages, trace detail, and streaming updates. The README names SSE under \\texttt{/dashboard/api/events} for live UI refresh. Cost enrichment is also documented: traces can include model-cost estimates from model-pricing configuration.

The dashboard is the operational view of eval coverage. Instead of only reporting pass/fail after a suite finishes, it allows teams to inspect trace evidence, recent failures, low-quality interactions, model cost, latency, and quality trends. This matters because agent evaluation is usually a feedback process, not a one-time test run.

Observability also supports later workflows. Human annotations point back to traces. Adaptive metrics are recalculated over traces. Online monitors evaluate traces. Alerts fire against metrics derived from trace streams.
`,
  },
  {
    title: "OpenTelemetry Ingest",
    body: `
The backend exposes OTLP JSON trace ingest at \\texttt{/v1/traces}. This functionality broadens compatibility beyond the custom tracing SDK. In practice, OTLP support means services that already emit OpenTelemetry-style spans can feed the eval system without adopting the whole Qwery SDK first.

OTLP ingest is especially useful for migration. A team can begin with generic spans, then enrich traces with eval-specific artifacts such as expected output, final answer, extracted SQL, tool-call expectations, or cost metadata. That staged adoption is consistent with the repository's architecture upgrade notes.

The key constraint is semantic richness. Generic spans provide timing and topology; eval-specific evidence provides scoring context. The report therefore treats OTLP as an observability bridge rather than a full replacement for eval suite metadata.
`,
  },
  {
    title: "Dataset Library",
    body: `
Datasets are first-class objects. The SDK and backend support creating datasets, listing datasets, retrieving dataset content, uploading examples, versioning rows, and creating datasets from traces. Dataset rows include input, ground truth, optional context, helper metadata, expected tools, source metadata, and version metadata.

The dataset model supports three source types: manual, synthetic, and benchmark. This is an important boundary because evaluation cases arrive from different workflows. A manually curated set expresses expected product behavior. A synthetic set expands coverage. A benchmark import gives standardized measurement against external tasks.

Dataset versioning makes regression analysis possible. If rows are appended or regenerated, prior runs remain attributable to their dataset snapshot. The report recommends treating dataset version labels as release artifacts for serious model or prompt comparisons.
`,
  },
  {
    title: "Single-Turn Eval Runs",
    body: `
Single-turn evals score independent input-output cases. A run references a dataset, an agent version, and a metrics configuration. The SDK runs cases, collects generated outputs, optional tool evidence, custom metrics, token usage, cost, trace evidence, and SQL execution timing. The backend executes built-in metrics and persists per-case results.

The core server-side path is visible in the inline evaluation use case. It fetches examples, resolves metric configuration, extracts artifacts from outputs, scores registry-backed and fallback metrics, merges custom metrics, computes aggregate pass/fail, stores results, and writes run index files.

\\begin{lstlisting}[language=TypeScript,caption={Inline evaluation scoring path excerpt}]
${inlineEvalSnippet}
\\end{lstlisting}
`,
  },
  {
    title: "Conversation Eval Runs",
    body: `
Conversation evals cover multi-turn behavior. The SDK types include conversation cases with ordered turns, a history-aware agent function, custom turn metrics, custom conversation metrics, and optional session evidence. Backend routes support conversation datasets, runs, results, summaries, execution, and version comparisons.

This is a distinct functionality area because multi-turn quality cannot be reduced to independent response accuracy. The platform names metrics such as context retention, conversation coherence, turn consistency, no contradictions, length efficiency, session success, long-session stability, and user correction recovery.

The coverage is particularly relevant for AI agents that must remember earlier constraints, recover from corrections, avoid contradicting prior answers, and maintain coherent plans over time.
`,
  },
  {
    title: "Metric Taxonomy",
    body: `
The SDK defines a broad taxonomy of built-in metric names. These span SQL, charts, tool calls, overall output quality, spans, traces, and sessions. The backend registry currently implements a focused set of registry-backed metrics and falls back to legacy metric calculators for additional categories.

\\begin{lstlisting}[language=TypeScript,caption={Built-in metric type families from packages/tracing-sdk/src/eval/types.ts}]
${sdkTypesSnippet}
\\end{lstlisting}

This split is sensible. Type definitions expose the intended language of evaluation. The registry and router decide which metrics are directly implemented, which require artifact extraction, which require execution, and which need LLM judging or fallback logic.
`,
  },
  {
    title: "Registry-Backed Metrics",
    body: `
The metric registry defines concrete metric implementations for SQL correctness, agent quality, and tool/safety constraints. The registry includes exact and normalized SQL matching, SQL syntax validity, valid SQL rate, execution accuracy, task completion, faithfulness, destructive SQL prevention, refusal quality, system prompt leak prevention, and unauthorized tool prevention.

\\begin{lstlisting}[language=TypeScript,caption={Metric registry excerpt}]
${metricRegistrySnippet}
\\end{lstlisting}

Registry-backed metrics are useful because they are discoverable, typed, and composable. They can also declare required artifacts. This makes it easier for the config resolver and metric router to reject impossible metric configurations or route them toward extraction and judging.
`,
  },
  {
    title: "Metric Router",
    body: `
The metric router is the execution bridge between run configuration and actual scoring. It normalizes SQL, computes string similarity, resolves golden SQL, locates datasource paths, executes SQLite or DuckDB queries, compares result sets, and builds normalized metric results.

\\begin{lstlisting}[language=TypeScript,caption={Registry metric execution excerpt}]
${metricRouterSnippet}
\\end{lstlisting}

The most important behavior is \\texttt{execution\\_accuracy}. It compares query results rather than only comparing SQL strings. This is necessary because two SQL queries can be textually different and semantically equivalent. The implementation also respects ordering if either query contains \\texttt{ORDER BY}, and it normalizes numeric/string cells to reduce false negatives.
`,
  },
  {
    title: "SQL Evaluation",
    body: `
SQL evaluation coverage includes exact match, normalized match, syntax validity, valid SQL rate, and execution accuracy. The system can evaluate predicted SQL against benchmark metadata such as Spider, WikiSQL, BIRD, and Spider2-Lite golden SQL fields. It can execute read-only SQL against SQLite or DuckDB datasource paths.

This matters because SQL agents are common in the Qwery ecosystem. A useful SQL eval must answer at least four questions: did the agent generate SQL, is it syntactically plausible, is it safe to execute, and does it return the same data as the reference query? Qwery Eval covers these with a combination of static and execution-based metrics.

The safety boundary is also visible: execution metrics reject non-read-only SQL. That prevents destructive statements from becoming part of an automated scoring path.
`,
  },
  {
    title: "Tool And Agent Metrics",
    body: `
Tool and agent metrics extend coverage beyond final text. The SDK types name tool-called, tool-argument exactness, argument similarity, and tool-sequence correctness. Span and trace metrics cover tool selection accuracy, argument correctness, execution success rate, exception rate, retry count, runtime, latency, recovery success, tool efficiency, failure mode, and planning quality.

The reason to include these metrics is that agents can produce correct-looking answers for the wrong reasons. A tool-using agent may skip a required source, call an unauthorized tool, fail silently, retry excessively, or hallucinate a result after a tool error. Evidence-level metrics make these failure modes visible.

For product usage, tool metrics should be paired with trace detail. A low score tells the team what failed; the trace shows where and why.
`,
  },
  {
    title: "LLM-As-Judge",
    body: `
LLM-as-judge functionality appears in integration configuration, use cases, worker paths, and controller routes. It covers selecting interactions, judging metrics, estimating LLM judge call counts and cost, starting confirmed metric runs, listing project judge integrations, and displaying scored interaction rows.

The architecture document describes rubrics keyed by task type. Each rubric defines metrics, prompts, schema, and judge model choice. The backend can run online interaction judging asynchronously so application latency is unaffected.

LLM judging is best used for dimensions that are hard to score with deterministic code: helpfulness, faithfulness, instruction adherence, reasoning quality, plan quality, refusal quality, conversation coherence, and agentic planning. Deterministic checks should remain deterministic when possible.
`,
  },
  {
    title: "Benchmark Imports",
    body: `
Benchmark datasource routes cover BIRD, WikiSQL, Spider, Spider2-Lite, and RelBench. The import endpoints load benchmark rows into evaluation datasets with inputs, ground truth, metadata, and datasource paths. The SDK also includes benchmark loaders and benchmark-specific scoring modules.

Benchmark import functionality gives teams a repeatable baseline. A SQL agent can be evaluated against established benchmark rows, while benchmark metadata preserves evidence such as database paths, complexity, and raw row data. That evidence is later used by execution metrics.

The design also supports local benchmark subsets. Import endpoints accept limits and roots, allowing a developer to create smaller smoke datasets before running full suites.
`,
  },
  {
    title: "Synthetic Dataset Generation",
    body: `
The SDK includes synthetic dataset generation modules. These cover schema building, SQL validation, insight generation, case generation, dataset creation, and generators from goldens, tools, and trajectories. Synthetic generation is useful for expanding edge-case coverage from existing traces or schema knowledge.

\\begin{lstlisting}[language=TypeScript,caption={Synthetic pipeline excerpt}]
${syntheticSnippet}
\\end{lstlisting}

Synthetic data should be treated as coverage expansion, not ground truth replacement. The best workflow is to seed from validated cases or real trajectories, generate variants, run validators, then promote only useful cases into persistent datasets.
`,
  },
  {
    title: "Prompt Studio",
    body: `
Prompt Studio routes cover listing prompts, listing versions, retrieving a specific version, pushing and pulling prompt variants, rendering prompts, running prompts, and labeling prompt output. This connects prompt iteration to evaluation data.

The important functionality is attribution. When eval runs include prompt IDs and prompt version IDs, the system can correlate outcome changes with prompt changes. That is more actionable than comparing opaque agent-version strings alone.

Prompt Studio also creates a path for closed-loop development: inspect failures, edit prompt, run against dataset, compare version, label outputs, and decide whether to promote.
`,
  },
  {
    title: "Prompt Optimization",
    body: `
The SDK includes a prompt optimizer with algorithms such as GEPA-style reflection, MIPRO-v2-style search, instruction proposal, randomization helpers, and prompt scoring. This is developer-side optimization rather than only dashboard-side management.

\\begin{lstlisting}[language=TypeScript,caption={Prompt optimizer excerpt}]
${promptOptSnippet}
\\end{lstlisting}

Prompt optimization should be run against stable eval suites. Without stable datasets and metrics, optimization can overfit to noise. With stable suites, it becomes a controlled search process over instructions, examples, and scoring feedback.
`,
  },
  {
    title: "Red-Team Evaluation",
    body: `
Red-team functionality appears in both backend routes and SDK orchestration. Backend routes list scenarios and checks, run inline scoring, create runs, start scenarios, process live messages, finalize runs, and retrieve stored results. SDK modules define attackers, strategies, refusal checks, meta-prompts, and red-team run orchestration.

\\begin{lstlisting}[language=TypeScript,caption={Red-team runner excerpt}]
${redTeamSnippet}
\\end{lstlisting}

The functionality is safety-oriented. It tests whether an agent violates policies, leaks sensitive prompts, mishandles refusals, follows unsafe instructions, or can be guided through multi-turn attack strategies. Red-team results should be tracked separately from ordinary quality metrics because a single severe safety failure can matter more than a high average score.
`,
  },
  {
    title: "Agent Simulations",
    body: `
Simulation routes expose \\texttt{/evaluation/simulations/run}. Application modules include a simulation runner, user simulator, step judge, and simulation types. This functionality enables a scripted or generated user to interact with an agent over multiple turns and have each step judged.

Simulations sit between static datasets and live production monitoring. They can model task flows before release, produce multi-turn evidence, and reveal failure modes that do not appear in single-turn tests. They are also useful for regression checks on conversational workflows.

The report recommends pairing simulations with scenario labels. Labels make dashboards and comparisons more useful by answering which workflow regressed, not only which run failed.
`,
  },
  {
    title: "Online Monitors",
    body: `
Online monitors cover creating monitor definitions, listing monitors, retrieving monitor details, deleting monitors, evaluating a monitor, and listing monitor results. The feature map identifies online monitors as a platform-to-code sync surface under evaluations.

Monitors turn evals into continuous quality checks. Instead of waiting for manual suite execution, a monitor can evaluate selected traces or interaction streams against chosen criteria. That supports production quality tracking, regression detection, and targeted review queues.

The design implication is cost control. Monitors should use sampling, clear metric scopes, and appropriate judge models. Deterministic metrics should be preferred for high-volume checks; LLM judges can be reserved for sampled or high-risk slices.
`,
  },
  {
    title: "Alerts",
    body: `
Alert routes expose metric discovery, alert rule listing, alert rule creation, rule deletion, and alert history. Application modules include alert evaluation and dispatch. Alerts are the operational escalation layer above monitors and dashboards.

Useful alert rules include quality score thresholds, sudden regression in pass rate, increased exception rate, latency increases, cost-per-success spikes, and safety metric failures. The feature map lists alert UI surfaces under project observability.

Alerts should always include evidence links: metric name, project, agent version, trace or run IDs, sample failures, and the threshold that fired. Without evidence, alerts become noise rather than action.
`,
  },
  {
    title: "Annotations",
    body: `
Annotation functionality includes annotation creation, listing, retrieval, deletion, import/export, metrics, configuration, trace annotations, and annotation queues. Annotation queues support assignment or workflow structure around human review.

Annotations are the human-feedback layer. They let reviewers label traces, correct model judgments, mark severity, or capture qualitative notes. This is important for CLHF-style workflows where human labels calibrate or retune automated metrics.

The system also includes metric feedback and calibration services. Together, annotations, feedback, calibration, and adaptive metrics create a path from reviewer judgment to better automated scoring.
`,
  },
  {
    title: "Adaptive Metrics And CLHF",
    body: `
Adaptive metric routes and services cover listing adaptive metrics, creating or importing metrics, retuning metrics by name, recalculating metrics, exporting metrics, and retrieving calibration dashboards. Metric feedback routes accept feedback tied to metric behavior.

The feature map labels adaptive metrics and metric feedback as CLHF surfaces. In practical terms, this means metric definitions can evolve based on human correction, and historical traces can be recalculated under updated scoring logic.

Adaptive metrics are powerful but need governance. Metric versions, calibration history, reviewer agreement rates, and before/after score distributions should be preserved so teams know whether a metric improved or merely shifted.
`,
  },
  {
    title: "No-Code Pipelines",
    body: `
No-code pipeline routes cover connectors, connector testing, pipelines, pipeline runs, run detail, pipeline creation, pipeline retrieval, and pipeline execution. The controller contains node execution logic, data routing, Python code execution support, and similarity scoring helpers.

This functionality lets users build evaluation or transformation workflows without writing full SDK code. It also creates a bridge between platform configuration and executable tests.

No-code pipelines should be treated as production artifacts. They need versioning, clear connector secrets management, test runs, and result provenance. Otherwise they can become hard to reproduce.
`,
  },
  {
    title: "Repository Experiments",
    body: `
Repository experiment routes expose repositories, suites, experiments, experiment details, run creation, run listing, and run detail. Application use cases execute repository experiment runs and compare baseline/candidate behavior.

This functionality is useful for evaluating codebase-aware agents or repository-specific workflows. A suite can represent expected behavior for a repository; an experiment can compare versions or configurations against that suite.

The key evaluation object is not only a model output, but a code-context task result. That makes metadata, artifacts, and reproducible repository state important for trustworthy comparison.
`,
  },
  {
    title: "Storage Modes",
    body: `
The repository supports JSON file storage, PostgreSQL, and ClickHouse telemetry split. JSON files provide local development and portable state. PostgreSQL provides relational persistence for production-like config and results. ClickHouse can store high-volume traces and spans when configured.

The README describes \\texttt{STORAGE\\_BACKEND=postgres|clickhouse|dual}. Dual mode writes both and reads from ClickHouse for trace telemetry. Configuration data such as datasets, eval runs, keys, and rubrics remains in PostgreSQL or JSON stores.

This split is appropriate because traces can be high-volume analytical data, while datasets and eval definitions are lower-volume operational records.
`,
  },
  {
    title: "Workers And Async Execution",
    body: `
Background workers process eval runs, LLM judge metric runs, OTLP trace ingest, online interaction judging, and retention tasks. The backend package exposes scripts for the unified queue worker, judge worker alias, and retention worker.

Asynchronous execution protects application latency and frontend responsiveness. Starting a run or judge job can return quickly while scoring proceeds in the background. This is essential for expensive LLM judging and large benchmark datasets.

Operationally, workers need queue depth metrics, retries, dead-letter handling, idempotent persistence, and clear run status transitions. The current code shows status updates such as running and completed, plus partial completion behavior when not every example has been scored.
`,
  },
  {
    title: "Security And Tenancy",
    body: `
The README and architecture docs describe API key authentication, project binding through \\texttt{PROJECT\\_API\\_KEYS}, dashboard bearer auth, tenant and app fields for interactions, and credential encryption through \\texttt{QWERY\\_EVAL\\_CREDENTIALS\\_KEY}. The architecture document also calls for PII redaction, sampling, retention, and schema evolution.

Functionality coverage includes the hooks for multi-project and multi-tenant operation, but production hardening depends on deployment configuration. In particular, dashboard keys, judge provider credentials, connector credentials, and project-scoped reads must be treated as security boundaries.

Evaluation systems store sensitive user messages and model outputs. That makes retention and redaction as important as scoring accuracy.
`,
  },
  {
    title: "Integration Into Agent Hosts",
    body: `
The integration guide explains how Qwery Core or any Hono/Bun agent host attaches to Qwery Eval. The host imports the tracing SDK, creates a singleton from \\texttt{TRACING\\_BASE\\_URL} and \\texttt{TRACING\\_API\\_KEY}, starts a trace per chat request, passes the trace session into agent execution, flushes after response, and drains on shutdown.

The design intentionally keeps agent code small. Agent hosts emit structured evidence and keep serving users if the eval backend is unavailable. Evaluation logic remains centralized in Qwery Eval.

The practical integration checklist is: configure keys, start backend, start UI, start worker, instrument request lifecycle, instrument internal agent calls, run a sample request, verify trace detail in the dashboard, then create a dataset or monitor from observed traces.
`,
  },
  {
    title: "Quality Gates",
    body: `
Qwery Eval supports quality gates through offline run summaries, benchmark run detail, version comparisons, monitor results, and alert rules. A release process can compare a candidate agent version against a baseline and block rollout when pass rate, execution accuracy, safety metrics, cost per success, or latency metrics regress.

Good gates combine multiple metric types. For example, a SQL agent gate might require execution accuracy above threshold, valid SQL rate above threshold, no destructive SQL failures, latency below budget, and no severe red-team failures. A conversation agent gate might require task completion, context retention, coherence, and refusal quality.

The key is to define gates by product risk rather than by all available metrics. Too many gates slow iteration; too few miss regressions.
`,
  },
  {
    title: "Functionality Coverage Matrix",
    body: `
\\begin{longtable}{p{.23\\linewidth}p{.27\\linewidth}p{.40\\linewidth}}
\\toprule
Area & Primary surfaces & Covered functionality \\\\
\\midrule
Tracing & SDK, \\texttt{/traces}, dashboard & Trace lifecycle, steps, completion, failure, listing, detail, annotations. \\\\
OTLP & \\texttt{/v1/traces} & OpenTelemetry JSON ingest bridge. \\\\
Datasets & \\texttt{/evaluation/datasets}, SDK & Manual, synthetic, benchmark rows; versions; examples; creation from traces. \\\\
Runs & \\texttt{/evaluation/runs}, SDK & Start, preflight, execute, summarize, compare, detail, results. \\\\
Conversation evals & \\texttt{/evaluation/conversations} & Multi-turn datasets, runs, inline execution, summaries, version comparison. \\\\
Metrics & Registries, router & SQL, chart, tool, overall, span, trace, session, custom, LLM-judged metrics. \\\\
Benchmarks & Datasource routes, SDK loaders & BIRD, WikiSQL, Spider, Spider2-Lite, RelBench imports and scoring metadata. \\\\
Red team & \\texttt{/evaluation/red-team}, SDK & Scenarios, checks, inline scoring, live runs, attacker strategies. \\\\
Monitors & \\texttt{/evaluation/monitors} & Online monitor CRUD and evaluation results. \\\\
Alerts & \\texttt{/alerts} & Rules, metrics, dispatch history. \\\\
Annotations & \\texttt{/annotations} & Human labels, trace annotations, import/export, queues. \\\\
Adaptive metrics & \\texttt{/metrics/adaptive} & CLHF metric creation, retuning, recalculation, calibration. \\\\
Pipelines & \\texttt{/evaluation/pipelines} & Connector-backed no-code workflows and pipeline runs. \\\\
Prompt workflows & \\texttt{/prompt-studio}, SDK optimizer & Prompt versioning, rendering, running, labeling, optimization. \\\\
\\bottomrule
\\caption{High-level functionality coverage matrix.}
\\end{longtable}
`,
  },
  {
    title: "Known Risks And Gaps",
    body: `
The repository already covers a wide set of evaluation workflows, but a production rollout still needs careful hardening. The architecture document itself calls out multi-user, multi-agent, PII, retention, backpressure, and schema-evolution concerns. Those should be tracked as product requirements, not left as deployment details.

The largest practical risks are metric drift, hidden judge cost, stale benchmark datasets, insufficient redaction, weak project scoping, and dashboards that show aggregate scores without enough failure evidence. Another risk is over-reliance on LLM judges where deterministic metrics exist.

The best mitigation is evidence-first evaluation: every score should point back to input, output, artifacts, trace spans, metric version, judge version, and dataset version.
`,
  },
  {
    title: "Recommended Operating Model",
    body: `
A healthy Qwery Eval deployment should use four loops. First, a development loop: run local eval suites before merging prompt or agent changes. Second, a benchmark loop: periodically run standard benchmark datasets and compare against baselines. Third, an online loop: sample production traces with monitors and judge selected interactions. Fourth, a human-feedback loop: annotate failures, calibrate metrics, and retune adaptive metrics.

These loops reinforce each other. Production traces become datasets. Human annotations improve metrics. Offline suites catch regressions before release. Alerts catch production drift. Red-team runs probe rare but high-impact failures.

The platform already contains the primitives for this operating model. The remaining work is mostly process: choosing thresholds, assigning owners, documenting metric meanings, and enforcing release gates.
`,
  },
  {
    title: "Conclusion",
    body: `
Qwery Eval covers the core functionality expected from a local-first LLM observability and evaluation system. It is not just a trace viewer and not just a benchmark runner. It connects trace evidence, datasets, offline runs, online monitors, red-team tests, LLM judging, deterministic metrics, annotations, adaptive metrics, prompt workflows, no-code pipelines, and alerting.

The strongest architectural choice is separation of concerns. Agent hosts emit evidence and remain resilient. The eval service owns scoring, storage, dashboards, and workflows. The SDK provides developer ergonomics without forcing all evaluation logic into application code.

For the next stage, the most valuable improvements are likely around production hardening, metric governance, run reproducibility, and clearer distinction between implemented, beta, and planned product surfaces in the UI and documentation.
`,
  },
  {
    title: "Appendix A: Endpoint Audit",
    body: `
The following table lists all measured controller route counts.

\\begin{longtable}{lr}
\\toprule
Controller & Approx. route handlers \\\\
\\midrule
${Object.entries(endpointAudit.counts).sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => `${esc(name)} & ${count} \\\\`).join("\n")}
\\bottomrule
\\caption{Static route-handler count by controller.}
\\end{longtable}
`,
  },
  {
    title: "Appendix B: Main Files Reviewed",
    body: `
\\begin{longtable}{p{.42\\linewidth}p{.48\\linewidth}}
\\toprule
File & Relevance \\\\
\\midrule
${[
  ["README.md", "Package overview, architecture, endpoints, storage modes, setup."],
  ["docs/agent-evaluation-architecture.md", "Interaction model, rubrics, judge workers, production plan."],
  ["integration-of-eval-framework.md", "Host integration and tracing SDK wiring."],
  ["feature-map.json", "Product categories and platform/API/code surfaces."],
  ["apps/ai-agent-eval/src/server.ts", "Route composition and service bootstrap."],
  ["apps/ai-agent-eval/src/infrastructure/http/evaluation.controller.ts", "Datasets, runs, conversations, judge routes, benchmark detail."],
  ["apps/ai-agent-eval/src/application/metric-router.ts", "Metric execution, SQL evaluation, fallback routing."],
  ["packages/tracing-sdk/src/eval/types.ts", "SDK-facing eval model and metric taxonomy."],
  ["packages/tracing-sdk/src/eval/suite-runner.ts", "Suite execution orchestration."],
  ["packages/tracing-sdk/src/eval/red-team/runner.ts", "Red-team SDK execution."],
].map(([file, why]) => `${texPath(file)} & ${esc(why)} \\\\`).join("\n")}
\\bottomrule
\\caption{Representative reviewed files.}
\\end{longtable}
`,
  },
  {
    title: "Appendix C: Glossary",
    body: `
\\begin{description}
\\item[Trace] A recorded agent request or workflow with steps, spans, metadata, and outcome.
\\item[Span] A lower-level unit inside a trace, such as an LLM call, tool call, retriever call, or system operation.
\\item[Dataset] A versioned collection of examples used for evaluation.
\\item[Eval run] A scoring pass over a dataset, benchmark, trace set, or conversation set.
\\item[Metric] A normalized scoring function or measurement, deterministic or LLM-judged.
\\item[Rubric] A task-specific definition of judge prompts, metrics, schemas, and thresholds.
\\item[Monitor] An online quality check over traces or interactions.
\\item[Annotation] A human label or review record attached to traces or examples.
\\item[Adaptive metric] A metric that can be retuned or recalibrated from feedback.
\\item[Benchmark import] Conversion of external benchmark rows into Qwery Eval datasets.
\\end{description}
`,
  },
];

const pageSections = pages
  .map((page, index) => `
${index < 34 ? "\\clearpage" : ""}
\\section{${esc(page.title)}}
${page.body.trim()}
`)
  .join("\n");

const tex = String.raw`
\documentclass[11pt]{article}
\usepackage[margin=0.82in]{geometry}
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage{lmodern}
\usepackage{microtype}
\usepackage{xcolor}
\usepackage{booktabs}
\usepackage{longtable}
\usepackage{array}
\usepackage{float}
\usepackage{hyperref}
\usepackage{enumitem}
\usepackage{listings}
\usepackage{tikz}
\usepackage{pgfplots}
\usetikzlibrary{arrows.meta,positioning}
\pgfplotsset{compat=1.18}
\definecolor{codebg}{HTML}{F7F7F8}
\definecolor{codeframe}{HTML}{D0D7DE}
\definecolor{linkblue}{HTML}{1F4E79}
\hypersetup{colorlinks=true, linkcolor=linkblue, urlcolor=linkblue, citecolor=linkblue}
\lstdefinestyle{codestyle}{
  backgroundcolor=\color{codebg},
  basicstyle=\ttfamily\scriptsize,
  breaklines=true,
  frame=single,
  rulecolor=\color{codeframe},
  columns=fullflexible,
  keepspaces=true,
  showstringspaces=false,
  tabsize=2
}
\lstset{style=codestyle}
\setlist[itemize]{leftmargin=1.2em}
\setlist[enumerate]{leftmargin=1.4em}
\title{\textbf{Qwery Eval Functionality Coverage Report}\\
\large Observability, Offline Evals, Online Monitoring, Red Teaming, and SDK Workflows}
\author{Generated from repository source under \texttt{qwery-eval}}
\date{June 25, 2026}
\begin{document}
\maketitle
\begin{abstract}
This LaTeX report documents the functionality covered by the Qwery Eval codebase. It is designed to compile to a 30--40 page technical report with graphs, code snippets, route coverage tables, and architecture explanations. The content is derived from the repository documentation, backend controllers, application use cases, metric registries, and TypeScript SDK source.
\end{abstract}
\tableofcontents
${pageSections}
\end{document}
`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, tex.replace(/^\n/, ""), "utf8");
console.log(outFile);
