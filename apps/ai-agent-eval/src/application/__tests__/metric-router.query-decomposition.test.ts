import { describe, expect, it } from "vitest";
import { executeResolvedMetrics } from "../metric-router";
import type {
  JudgeResponse,
  LLMJudgeClient,
} from "../use-cases/judge-interaction.use-case";
import {
  EMPTY_METRICS_CONFIG,
  type DatasetExample,
  type DatasetExampleId,
  type DatasetId,
} from "../../domain/evaluation";

function buildExample(
  metadata: Record<string, unknown>,
  goldenOutput = "SELECT COUNT(*) FROM widgets WHERE status = 'active'",
): DatasetExample {
  return {
    id: "example-1" as DatasetExampleId,
    datasetId: "dataset-1" as DatasetId,
    versionId: null,
    input: "How many widgets are active?",
    output: null,
    context: null,
    goldenOutput,
    metadata,
    createdAt: new Date(0),
  };
}

class FakeJudgeClient implements LLMJudgeClient {
  calls: Array<Parameters<LLMJudgeClient["judge"]>[0]> = [];
  constructor(
    private readonly respond: (
      input: Parameters<LLMJudgeClient["judge"]>[0],
    ) => JudgeResponse,
  ) {}
  async judge(input: Parameters<LLMJudgeClient["judge"]>[0]): Promise<JudgeResponse> {
    this.calls.push(input);
    return this.respond(input);
  }
}

function anchorFourResponse(): JudgeResponse {
  return {
    model: "fake-judge-model",
    overallConfidence: 0.9,
    metrics: [
      {
        metricName: "query_decomposition_score",
        score: 0.8,
        label: "pass",
        reason: "anchor=4: covers the filter and count, minor step missing",
        details: { matched_steps: [1], missing_steps: [] },
      },
    ],
  };
}

function decompositionStepsResponse(steps: string[]): JudgeResponse {
  return {
    model: "fake-judge-model",
    overallConfidence: 0.9,
    metrics: [
      {
        metricName: "sql_decomposition_steps",
        score: 1,
        label: "pass",
        reason: "auto-decomposed from golden SQL",
        details: { steps },
      },
    ],
  };
}

// Routes by rubric.taskType so tests can simulate the two-call
// generate-then-score flow with distinct canned responses per call.
class RoutingJudgeClient implements LLMJudgeClient {
  calls: Array<Parameters<LLMJudgeClient["judge"]>[0]> = [];
  constructor(private readonly responses: Record<string, JudgeResponse>) {}
  async judge(input: Parameters<LLMJudgeClient["judge"]>[0]): Promise<JudgeResponse> {
    this.calls.push(input);
    const response = this.responses[input.rubric.taskType];
    if (!response) throw new Error(`No fake response for task_type ${input.rubric.taskType}`);
    return response;
  }
}

async function runWithDecomposition(params: {
  metadata: Record<string, unknown>;
  judgeClient?: LLMJudgeClient;
  agentOutput?: string;
  goldenOutput?: string;
}) {
  const goldenOutput = params.goldenOutput ?? "SELECT COUNT(*) FROM widgets WHERE status = 'active'";
  return executeResolvedMetrics({
    goldenOutput,
    agentOutput: params.agentOutput ?? goldenOutput,
    legacyConfig: { ...EMPTY_METRICS_CONFIG, sql: ["query_decomposition_score"] },
    artifacts: {
      rawResponse: params.agentOutput ?? goldenOutput,
      sql: params.agentOutput ?? goldenOutput,
    },
    example: buildExample(params.metadata, goldenOutput),
    judgeClient: params.judgeClient,
  });
}

describe("executeResolvedMetrics — query_decomposition_score", () => {
  it("generates steps from the golden SQL and scores when no subSqlSteps annotation exists", async () => {
    const judgeClient = new RoutingJudgeClient({
      sql_step_decomposition: decompositionStepsResponse([
        "Filter widgets to status='active'",
        "Count the rows",
      ]),
      query_decomposition: anchorFourResponse(),
    });
    const results = await runWithDecomposition({ metadata: {}, judgeClient });

    const metric = results.find((r) => r.metric === "query_decomposition_score");
    expect(metric?.score).toBe(0.8);
    expect(metric?.labels?.steps_source).toBe("generated");

    expect(judgeClient.calls).toHaveLength(2);
    expect(judgeClient.calls[0]?.rubric.taskType).toBe("sql_step_decomposition");
    expect(judgeClient.calls[0]?.prompt.user).toContain(
      "SELECT COUNT(*) FROM widgets WHERE status = 'active'",
    );
    expect(judgeClient.calls[1]?.prompt.user).toContain("Filter widgets to status='active'");
  });

  it("omits the metric entirely when there are neither subSqlSteps nor a golden SQL to generate from", async () => {
    const judgeClient = new FakeJudgeClient(anchorFourResponse);
    const results = await runWithDecomposition({ metadata: {}, judgeClient, goldenOutput: "" });

    expect(results.find((r) => r.metric === "query_decomposition_score")).toBeUndefined();
    expect(judgeClient.calls).toHaveLength(0);
  });

  it("omits the metric entirely when generation returns no usable steps", async () => {
    const judgeClient = new RoutingJudgeClient({
      sql_step_decomposition: decompositionStepsResponse([]),
      query_decomposition: anchorFourResponse(),
    });
    const results = await runWithDecomposition({ metadata: {}, judgeClient });

    expect(results.find((r) => r.metric === "query_decomposition_score")).toBeUndefined();
    expect(judgeClient.calls).toHaveLength(1);
  });

  it("omits the metric entirely when subSqlSteps exist but no judge client is supplied", async () => {
    const results = await runWithDecomposition({
      metadata: { subSqlSteps: ["Filter widgets to status='active'", "Count the rows"] },
    });

    expect(results.find((r) => r.metric === "query_decomposition_score")).toBeUndefined();
  });

  it("calls the judge and normalizes the anchor-based score once both are present", async () => {
    const judgeClient = new FakeJudgeClient(anchorFourResponse);
    const results = await runWithDecomposition({
      metadata: { subSqlSteps: ["Filter widgets to status='active'", "Count the rows"] },
      judgeClient,
    });

    const metric = results.find((r) => r.metric === "query_decomposition_score");
    expect(metric?.score).toBe(0.8);
    expect(metric?.passed).toBe(true);
    expect(metric?.category).toBe("sql");
    expect(metric?.detail).toContain("anchor=4");
    expect(metric?.labels?.judge_model).toBe("fake-judge-model");
    expect(metric?.labels?.steps_source).toBe("annotated");

    expect(judgeClient.calls).toHaveLength(1);
    expect(judgeClient.calls[0]?.prompt.user).toContain("Filter widgets to status='active'");
    expect(judgeClient.calls[0]?.prompt.user).toContain("Count the rows");
  });

  it("scores 0 with a clear detail message when the judge call throws", async () => {
    const failingClient: LLMJudgeClient = {
      judge: async () => {
        throw new Error("provider unavailable");
      },
    };
    const results = await runWithDecomposition({
      metadata: { subSqlSteps: ["Filter widgets to status='active'", "Count the rows"] },
      judgeClient: failingClient,
    });

    const metric = results.find((r) => r.metric === "query_decomposition_score");
    expect(metric?.score).toBe(0);
    expect(metric?.detail).toContain("provider unavailable");
  });

  it("scores 0 when the judge response omits the metric", async () => {
    const emptyClient = new FakeJudgeClient(() => ({
      model: "fake-judge-model",
      overallConfidence: 0.5,
      metrics: [],
    }));
    const results = await runWithDecomposition({
      metadata: { subSqlSteps: ["Filter widgets to status='active'", "Count the rows"] },
      judgeClient: emptyClient,
    });

    const metric = results.find((r) => r.metric === "query_decomposition_score");
    expect(metric?.score).toBe(0);
    expect(metric?.detail).toBe("LLM judge did not return this metric");
  });
});
