/**
 * End-to-end CLHF smoke test against a running ai-agent-eval server.
 *
 * Usage:
 *   pnpm dev:backend   # terminal 1
 *   pnpm clhf:smoke    # terminal 2
 *
 * Env:
 *   EVAL_BASE_URL          default http://localhost:4097
 *   EVAL_API_KEY           minted integrator key (required)
 *   CLHF_PROJECT_ID        default demo
 *   CLHF_METRIC_NAME       default faithfulness
 *   CLHF_SKIP_RECALCULATE  set to 1 to skip recalculate (no LLM judge needed)
 */

type ApiError = { error?: string; message?: string };

const API_BASE = (process.env["EVAL_BASE_URL"] ?? "http://localhost:4097").replace(
  /\/+$/,
  "",
);
const API_KEY = process.env["EVAL_API_KEY"]?.trim();
if (!API_KEY) {
  throw new Error("Set EVAL_API_KEY before running clhf-smoke.");
}
const PROJECT_ID = process.env["CLHF_PROJECT_ID"] ?? "demo";
const METRIC_NAME = process.env["CLHF_METRIC_NAME"] ?? "faithfulness";
const SKIP_RECALCULATE = process.env["CLHF_SKIP_RECALCULATE"] === "1";
const ACTOR = "clhf-smoke";

function log(step: string, detail?: unknown) {
  process.stdout.write(`\n[clhf-smoke] ${step}\n`);
  if (detail !== undefined) {
    process.stdout.write(`${JSON.stringify(detail, null, 2)}\n`);
  }
}

async function api<T>(
  path: string,
  init?: RequestInit & { query?: Record<string, string | undefined> },
): Promise<T> {
  const url = new URL(path, `${API_BASE}/`);
  if (init?.query) {
    for (const [key, value] of Object.entries(init.query)) {
      if (value) url.searchParams.set(key, value);
    }
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${API_KEY}`,
    "x-user-id": ACTOR,
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(url, { ...init, headers });
  const text = await response.text();
  let payload: T & ApiError = {} as T & ApiError;
  if (text) {
    payload = JSON.parse(text) as T & ApiError;
  }

  if (!response.ok) {
    const message =
      payload.error ??
      payload.message ??
      (text || `HTTP ${response.status}`);
    throw new Error(`${init?.method ?? "GET"} ${url.pathname} failed (${response.status}): ${message}`);
  }

  return payload;
}

async function createCompletedTrace(index: number): Promise<string> {
  const created = await api<{ id: string }>("/traces", {
    method: "POST",
    body: JSON.stringify({
      projectId: PROJECT_ID,
      agentVersion: "clhf-smoke",
      modelName: "gpt-5-mini",
      input: `CLHF smoke trace ${index}: What is the capital of France?`,
    }),
  });

  await api(`/traces/${created.id}/complete`, {
    method: "POST",
    body: JSON.stringify({
      output:
        index % 2 === 0
          ? "Paris is the capital of France."
          : "The capital of France is Paris, located on the Seine.",
    }),
  });

  return created.id;
}

async function seedFeedback(traceIds: string[]) {
  const scenarios: Array<{
    verdict: "agree" | "disagree";
    automatedScore: number;
    automatedReason: string;
    qualitativeFeedback?: string;
    suggestedScore?: number;
  }> = [
    {
      verdict: "disagree",
      automatedScore: 0.2,
      automatedReason: "Response missing geographic context.",
      qualitativeFeedback: "The answer correctly named Paris; score was too harsh.",
      suggestedScore: 0.9,
    },
    {
      verdict: "disagree",
      automatedScore: 0.3,
      automatedReason: "Insufficient detail in the response.",
      qualitativeFeedback: "A direct factual answer should pass for this prompt.",
      suggestedScore: 0.85,
    },
    {
      verdict: "disagree",
      automatedScore: 0.1,
      automatedReason: "Output appears fabricated.",
      qualitativeFeedback: "Paris is verifiable; this is not hallucinated.",
      suggestedScore: 0.95,
    },
    { verdict: "agree", automatedScore: 0.8, automatedReason: "Factually correct." },
    { verdict: "agree", automatedScore: 0.75, automatedReason: "Addresses the question." },
  ];

  for (let index = 0; index < scenarios.length; index += 1) {
    const traceId = traceIds[index]!;
    const scenario = scenarios[index]!;
    await api("/metrics/feedback", {
      method: "POST",
      body: JSON.stringify({
        projectId: PROJECT_ID,
        metricName: METRIC_NAME,
        sourceType: "observability",
        sourceId: "clhf-smoke",
        entityLevel: "trace",
        entityId: traceId,
        traceId,
        automatedScore: scenario.automatedScore,
        automatedReason: scenario.automatedReason,
        verdict: scenario.verdict,
        qualitativeFeedback: scenario.qualitativeFeedback ?? null,
        suggestedScore: scenario.suggestedScore ?? null,
      }),
    });
  }
}

async function main() {
  log("Config", {
    API_BASE,
    PROJECT_ID,
    METRIC_NAME,
    SKIP_RECALCULATE,
  });

  log("Step 1 — calibration dashboard (before)");
  const dashboardBefore = await api<{ metrics: Array<{ metricName: string; readyForRetune: boolean }> }>(
    "/metrics/calibration/dashboard",
    { query: { projectId: PROJECT_ID } },
  );
  const beforeEntry = dashboardBefore.metrics.find((row) => row.metricName === METRIC_NAME);
  log("Current metric row", beforeEntry ?? "(not listed yet)");

  log("Step 2 — create 5 completed traces");
  const traceIds: string[] = [];
  for (let index = 1; index <= 5; index += 1) {
    traceIds.push(await createCompletedTrace(index));
  }
  log("Trace IDs", traceIds);

  log("Step 3 — submit mixed human feedback (3 disagree, 2 agree)");
  await seedFeedback(traceIds);

  const summary = await api<{
    summary: { total: number; agree: number; disagree: number; readyForRetune: boolean };
  }>("/metrics/feedback/summary", {
    query: { projectId: PROJECT_ID, metricName: METRIC_NAME },
  });
  log("Feedback summary", summary.summary);
  if (!summary.summary.readyForRetune) {
    throw new Error("Expected readyForRetune=true after seeding feedback.");
  }

  log("Step 4 — retune (draft version)");
  const retune = await api<{
    metricId: string;
    version: { id: string; version: number; status: string };
    changelog: string;
    mode: string;
  }>(`/metrics/adaptive/by-name/${encodeURIComponent(METRIC_NAME)}/retune`, {
    method: "POST",
    query: { projectId: PROJECT_ID },
  });
  log("Retune result", {
    metricId: retune.metricId,
    draftVersion: retune.version.version,
    mode: retune.mode,
    changelog: retune.changelog,
  });

  log("Step 5 — activate draft (admin)");
  const activated = await api<{ version: { id: string; version: number; status: string } }>(
    `/metrics/adaptive/${retune.metricId}/versions/${retune.version.id}/activate`,
    {
      method: "POST",
      query: { projectId: PROJECT_ID },
      headers: { "x-user-role": "admin" },
    },
  );
  log("Activated version", activated.version);

  if (!SKIP_RECALCULATE) {
    log("Step 6 — recalculate feedback entities");
    try {
      const recalc = await api<{
        run: {
          status: string;
          completedEntities: number;
          failedEntities: number;
          comparisons: Array<{
            entityId: string;
            previousScore: number | null;
            newScore: number | null;
            delta: number | null;
            error?: string | null;
          }>;
        };
      }>(`/metrics/adaptive/by-name/${encodeURIComponent(METRIC_NAME)}/recalculate`, {
        method: "POST",
        query: { projectId: PROJECT_ID },
      });
      log("Recalculation run", {
        status: recalc.run.status,
        completed: recalc.run.completedEntities,
        failed: recalc.run.failedEntities,
        sampleComparisons: recalc.run.comparisons.slice(0, 3),
      });
    } catch (err) {
      log(
        "Recalculate skipped or failed (configure LLM judge or set CLHF_SKIP_RECALCULATE=1)",
        err instanceof Error ? err.message : String(err),
      );
    }
  } else {
    log("Step 6 — recalculate skipped (CLHF_SKIP_RECALCULATE=1)");
  }

  log("Step 7 — calibration detail (after)");
  const detail = await api<{
    calibration: {
      agreementRate: number | null;
      feedbackTotal: number;
      readyForRetune: boolean;
      activeVersion: { version: number } | null;
      draftCount: number;
    };
  }>(`/metrics/calibration/${encodeURIComponent(METRIC_NAME)}`, {
    query: { projectId: PROJECT_ID },
  });
  log("Calibration", detail.calibration);

  log("Done — CLHF loop exercised: feedback → retune → activate → recalculate");
}

main().catch((err) => {
  process.stderr.write(
    `\n[clhf-smoke] Failed: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.stderr.write(
    "Ensure the API is running: pnpm dev:backend\n",
  );
  process.exit(1);
});
