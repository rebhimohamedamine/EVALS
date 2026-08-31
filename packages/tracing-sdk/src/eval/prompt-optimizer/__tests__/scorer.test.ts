import { describe, expect, it, vi, beforeEach } from "vitest";
import { Scorer } from "../scorer";
import { Prompt } from "../prompt";
import type { Golden } from "../../eval-dataset";
import type { Metric, ModelCallback } from "../types";
import type { CustomMetric } from "../../types";

const { findOrCreateDataset, uploadExamples, startRun, executeInline } =
  vi.hoisted(() => ({
    findOrCreateDataset: vi.fn(),
    uploadExamples: vi.fn(),
    startRun: vi.fn(),
    executeInline: vi.fn(),
  }));

vi.mock("../../eval-client", () => ({
  EvalClient: class {
    findOrCreateDataset = findOrCreateDataset;
    uploadExamples = uploadExamples;
    startRun = startRun;
    executeInline = executeInline;
  },
}));

function golden(id: string, overrides: Partial<Golden> = {}): Golden {
  return { id, input: `input-${id}`, groundTruth: `gt-${id}`, ...overrides };
}

const prompt = new Prompt({ textTemplate: "Classify: {{input}}" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Scorer.resolveGoldens", () => {
  it("returns the raw goldens array when no dataset is provided", async () => {
    const goldens = [golden("1"), golden("2")];
    const scorer = new Scorer({ goldens, modelCallback: vi.fn() });

    await expect(scorer.resolveGoldens()).resolves.toEqual(goldens);
  });

  it("returns an empty array when neither dataset nor goldens are provided", async () => {
    const scorer = new Scorer({ modelCallback: vi.fn() });

    await expect(scorer.resolveGoldens()).resolves.toEqual([]);
  });

  it("pushes then pulls remotely when a dataset is provided and useBackend is not disabled", async () => {
    const push = vi.fn().mockResolvedValue(undefined);
    const pull = vi.fn().mockResolvedValue([golden("1")]);
    const dataset = {
      push,
      pull,
    } as unknown as import("../../eval-dataset").EvalDataset;

    const scorer = new Scorer({
      dataset,
      modelCallback: vi.fn(),
      evalConfig: { baseUrl: "http://backend.example" },
    });

    const result = await scorer.resolveGoldens();

    expect(push).toHaveBeenCalledWith({
      baseUrl: "http://backend.example",
      projectId: undefined,
    });
    expect(pull).toHaveBeenCalledWith({
      local: false,
      baseUrl: "http://backend.example",
    });
    expect(result).toEqual([golden("1")]);
  });

  it("skips push and pulls locally when evalConfig.useBackend is false", async () => {
    const push = vi.fn().mockResolvedValue(undefined);
    const pull = vi.fn().mockResolvedValue([golden("1")]);
    const dataset = {
      push,
      pull,
    } as unknown as import("../../eval-dataset").EvalDataset;

    const scorer = new Scorer({
      dataset,
      modelCallback: vi.fn(),
      evalConfig: { useBackend: false },
    });

    await scorer.resolveGoldens();

    expect(push).not.toHaveBeenCalled();
    expect(pull).toHaveBeenCalledWith({ local: true, baseUrl: undefined });
  });
});

describe("Scorer.scorePrompt — local metrics", () => {
  it("calls modelCallback for every golden and aggregates local metric scores", async () => {
    const goldens = [golden("1"), golden("2")];
    const modelCallback: ModelCallback = vi.fn(
      async (_p, g) => `output-for-${g.id}`,
    );
    const exactMatch: Metric = {
      name: "exact_match",
      async score({ expected, actual }) {
        return actual === `output-for-${expected?.replace("gt-", "")}` ? 1 : 0;
      },
    };

    const scorer = new Scorer({
      goldens,
      modelCallback,
      localMetrics: [exactMatch],
    });
    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(modelCallback).toHaveBeenCalledTimes(2);
    expect(modelCallback).toHaveBeenCalledWith(prompt, goldens[0]);
    expect(modelCallback).toHaveBeenCalledWith(prompt, goldens[1]);
    expect(result.candidateId).toBe("candidate-0");
    expect(result.scores).toHaveLength(2);
    expect(result.scores[0]).toMatchObject({
      goldenId: "1",
      input: "input-1",
      expectedOutput: "gt-1",
      actualOutput: "output-for-1",
      scoresByMetric: { exact_match: 1 },
      aggregate: 1,
    });
  });

  it("clamps out-of-range scores into [0, 1]", async () => {
    const goldens = [golden("1")];
    const overShoot: Metric = {
      name: "overshoot",
      async score() {
        return 1.5;
      },
    };
    const underShoot: Metric = {
      name: "undershoot",
      async score() {
        return -0.5;
      },
    };

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      localMetrics: [overShoot, underShoot],
    });
    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(result.scores[0]!.scoresByMetric).toEqual({
      overshoot: 1,
      undershoot: 0,
    });
    expect(result.scores[0]!.aggregate).toBe(0.5);
  });

  it("turns a thrown error in a local metric into a score of 0 with the error message as detail", async () => {
    const goldens = [golden("1")];
    const failing: Metric = {
      name: "flaky",
      async score() {
        throw new Error("boom");
      },
    };

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      localMetrics: [failing],
    });
    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    const metric = result.scores[0]!.metrics.find((m) => m.name === "flaky")!;
    expect(metric).toMatchObject({ score: 0, passed: false, detail: "boom" });
  });

  it("runs golden-attached and global customMetrics, supporting both numeric and {score, detail} returns", async () => {
    const numericMetric: CustomMetric = {
      name: "numeric",
      fn: () => 0.9,
    };
    const detailedMetric: CustomMetric = {
      name: "detailed",
      fn: () => ({ score: 0.4, detail: "partial match" }),
    };
    const goldens = [golden("1", { customMetrics: [numericMetric] })];

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      customMetrics: [detailedMetric],
    });
    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    const metrics = result.scores[0]!.metrics;
    expect(metrics.find((m) => m.name === "numeric")).toMatchObject({
      score: 0.9,
      passed: true,
    });
    expect(metrics.find((m) => m.name === "numeric")).not.toHaveProperty(
      "detail",
    );
    expect(metrics.find((m) => m.name === "detailed")).toMatchObject({
      score: 0.4,
      passed: false,
      detail: "partial match",
    });
  });

  it("catches an error thrown by a custom metric fn the same way as local metrics", async () => {
    const failing: CustomMetric = {
      name: "failing-custom",
      fn: () => {
        throw new Error("custom boom");
      },
    };
    const goldens = [golden("1")];

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      customMetrics: [failing],
    });
    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(result.scores[0]!.metrics[0]).toMatchObject({
      score: 0,
      passed: false,
      detail: "custom boom",
    });
  });

  it("returns aggregate 0 when there are no metrics configured at all", async () => {
    const goldens = [golden("1")];
    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
    });

    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(result.scores[0]!.aggregate).toBe(0);
    expect(result.aggregate).toBe(0);
  });
});

describe("Scorer.scorePrompt — concurrency", () => {
  it("defaults to concurrency 1: modelCallback calls never overlap and run in golden order", async () => {
    const goldens = [golden("1"), golden("2"), golden("3")];
    let active = 0;
    const callOrder: string[] = [];
    const modelCallback: ModelCallback = vi.fn(async (_p, g) => {
      active += 1;
      if (active > 1) throw new Error("overlap detected");
      await new Promise((resolve) => setTimeout(resolve, 5));
      callOrder.push(g.id);
      active -= 1;
      return "output";
    });

    const scorer = new Scorer({ goldens, modelCallback });
    await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(callOrder).toEqual(["1", "2", "3"]);
  });

  it("runs up to asyncConfig.maxConcurrent modelCallback calls in parallel", async () => {
    const goldens = [golden("1"), golden("2"), golden("3"), golden("4")];
    let active = 0;
    let maxActive = 0;
    const modelCallback: ModelCallback = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return "output";
    });

    const scorer = new Scorer({
      goldens,
      modelCallback,
      asyncConfig: { maxConcurrent: 2 },
    });
    await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(maxActive).toBe(2);
  });
});

describe("Scorer.aggregate", () => {
  it("returns the mean aggregate across candidate scores", async () => {
    const goldens = [golden("1"), golden("2")];
    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
    });
    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(scorer.aggregate(result.scores)).toBe(result.aggregate);
  });

  it("returns 0 for an empty scores array", () => {
    const scorer = new Scorer({ goldens: [], modelCallback: vi.fn() });

    expect(scorer.aggregate([])).toBe(0);
  });
});

describe("Scorer — backend metrics", () => {
  it("never constructs a backend call when no builtInMetrics are configured", async () => {
    const goldens = [golden("1")];
    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
    });

    await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(findOrCreateDataset).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
    expect(executeInline).not.toHaveBeenCalled();
  });

  it("skips the backend even with builtInMetrics configured when evalConfig.useBackend is false", async () => {
    const goldens = [golden("1")];
    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      builtInMetrics: { overall: ["exact_match"] },
      evalConfig: { useBackend: false, datasetName: "ds" },
    });

    await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(findOrCreateDataset).not.toHaveBeenCalled();
  });

  it("auto-generates a dataset name when builtInMetrics are configured but neither a dataset nor evalConfig.datasetName is provided", async () => {
    const goldens = [golden("1")];
    findOrCreateDataset.mockResolvedValue("dataset-auto");
    uploadExamples.mockResolvedValue(["ex-1"]);
    startRun.mockResolvedValue("run-auto");
    executeInline.mockResolvedValue({
      avgScore: 1,
      results: [{ exampleId: "ex-1", metrics: [] }],
    });

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      builtInMetrics: { overall: ["exact_match"] },
    });

    await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(findOrCreateDataset).toHaveBeenCalledWith(
      expect.stringMatching(/^prompt-optimizer-/),
      "Prompt optimizer dataset",
      undefined,
      undefined,
      undefined,
    );
  });

  it("prepares the backend dataset, starts a run, executes inline, and maps results back onto goldens in order", async () => {
    const goldens = [golden("1"), golden("2")];
    findOrCreateDataset.mockResolvedValue("dataset-abc");
    uploadExamples.mockResolvedValue(["ex-1", "ex-2"]);
    startRun.mockResolvedValue("run-xyz");
    executeInline.mockResolvedValue({
      runId: "run-xyz",
      total: 2,
      passed: 2,
      failed: 0,
      avgScore: 1,
      results: [
        {
          exampleId: "ex-1",
          metrics: [
            {
              name: "exact_match",
              category: "backend",
              score: 1,
              passed: true,
            },
          ],
        },
        {
          exampleId: "ex-2",
          metrics: [
            {
              metric: "exact_match",
              category: "backend",
              score: 0,
              passed: false,
            },
          ],
        },
      ],
    });

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async (_p, g) => `output-${g.id}`),
      builtInMetrics: { overall: ["exact_match"] },
      evalConfig: {
        datasetName: "feelings",
        baseUrl: "http://backend.example",
      },
    });

    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(findOrCreateDataset).toHaveBeenCalledWith(
      "feelings",
      "Prompt optimizer dataset",
      undefined,
      undefined,
      undefined,
    );
    expect(uploadExamples).toHaveBeenCalledWith(
      "dataset-abc",
      goldens.map((g) => ({
        input: g.input,
        groundTruth: g.groundTruth,
        context: undefined,
        helpers: undefined,
        expectedTools: undefined,
        metadata: { caseId: g.id },
      })),
    );
    expect(startRun).toHaveBeenCalledWith(
      expect.objectContaining({
        datasetId: "dataset-abc",
        metrics: { overall: ["exact_match"] },
        agentVersion: expect.stringMatching(/^prompt-optimizer-/),
      }),
    );
    expect(executeInline).toHaveBeenCalledWith("run-xyz", [
      { exampleId: "ex-1", generatedOutput: "output-1", customMetrics: [] },
      { exampleId: "ex-2", generatedOutput: "output-2", customMetrics: [] },
    ]);

    expect(result.scores[0]!.scoresByMetric).toEqual({ exact_match: 1 });
    // Falls back from `.name` to `.metric` when the backend result uses that field instead.
    expect(result.scores[1]!.scoresByMetric).toEqual({ exact_match: 0 });
  });

  it("falls back to '(unknown)' when a backend metric result has neither name nor metric", async () => {
    const goldens = [golden("1")];
    findOrCreateDataset.mockResolvedValue("dataset-abc");
    uploadExamples.mockResolvedValue(["ex-1"]);
    startRun.mockResolvedValue("run-xyz");
    executeInline.mockResolvedValue({
      runId: "run-xyz",
      total: 1,
      passed: 1,
      failed: 0,
      avgScore: 1,
      results: [
        {
          exampleId: "ex-1",
          metrics: [{ category: "backend", score: 1, passed: true }],
        },
      ],
    });

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      builtInMetrics: { overall: ["exact_match"] },
      evalConfig: { datasetName: "feelings" },
    });
    const result = await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(result.scores[0]!.scoresByMetric).toEqual({ "(unknown)": 1 });
  });

  it("uses evalConfig.agentVersion instead of the generated default when provided", async () => {
    const goldens = [golden("1")];
    findOrCreateDataset.mockResolvedValue("dataset-abc");
    uploadExamples.mockResolvedValue(["ex-1"]);
    startRun.mockResolvedValue("run-xyz");
    executeInline.mockResolvedValue({
      runId: "run-xyz",
      total: 1,
      passed: 1,
      failed: 0,
      avgScore: 1,
      results: [{ exampleId: "ex-1", metrics: [] }],
    });

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      builtInMetrics: { overall: ["exact_match"] },
      evalConfig: { datasetName: "feelings", agentVersion: "v-fixed" },
    });
    await scorer.scorePrompt("candidate-0", prompt, goldens);

    expect(startRun).toHaveBeenCalledWith(
      expect.objectContaining({ agentVersion: "v-fixed" }),
    );
  });

  it("prepares the backend dataset only once across repeated scorePrompt calls on the same Scorer instance", async () => {
    const goldens = [golden("1")];
    findOrCreateDataset.mockResolvedValue("dataset-abc");
    uploadExamples.mockResolvedValue(["ex-1"]);
    startRun.mockResolvedValue("run-xyz");
    executeInline.mockResolvedValue({
      runId: "run-xyz",
      total: 1,
      passed: 1,
      failed: 0,
      avgScore: 1,
      results: [{ exampleId: "ex-1", metrics: [] }],
    });

    const scorer = new Scorer({
      goldens,
      modelCallback: vi.fn(async () => "output"),
      builtInMetrics: { overall: ["exact_match"] },
      evalConfig: { datasetName: "feelings" },
    });

    await scorer.scorePrompt("candidate-0", prompt, goldens);
    await scorer.scorePrompt("candidate-1", prompt, goldens);

    expect(findOrCreateDataset).toHaveBeenCalledTimes(1);
    expect(uploadExamples).toHaveBeenCalledTimes(1);
    expect(startRun).toHaveBeenCalledTimes(2);
  });
});
