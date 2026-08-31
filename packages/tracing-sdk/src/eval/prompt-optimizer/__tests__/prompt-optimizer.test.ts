import { describe, expect, it, vi, beforeEach } from "vitest";
import { PromptOptimizer, optimizePrompt } from "../prompt-optimizer";
import { Prompt } from "../prompt";
import { Random } from "../random";
import type {
  AlgorithmExecuteResult,
  AlgorithmRunner,
  Golden,
  RunnerStatusEvent,
} from "../types";
import type { Scorer } from "../scorer";
import type { Rewriter } from "../rewriter";

function fakeAlgorithm(result: AlgorithmExecuteResult): AlgorithmRunner {
  return {
    name: "FakeAlgorithm",
    random: new Random(1),
    scorer: {} as Scorer,
    _rewriter: {} as Rewriter,
    execute: vi.fn(async () => result),
  };
}

const goldens: Golden[] = [{ id: "g0", input: "input-0", groundTruth: "gt-0" }];
const prompt = new Prompt({ textTemplate: "base" });

function fakeReport(bestId = "candidate-1"): AlgorithmExecuteResult["report"] {
  return {
    optimizationId: "opt-1",
    algorithm: "FakeAlgorithm",
    bestId,
    acceptedIterations: [],
    parents: { "candidate-0": null },
    scores: {},
    prompts: { "candidate-0": prompt.toJSON() },
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("PromptOptimizer construction", () => {
  it("wires a Scorer and Rewriter into the algorithm instance during construction, before optimize() is ever called", () => {
    const algorithm = fakeAlgorithm({
      bestPrompt: prompt,
      report: fakeReport(),
    });

    new PromptOptimizer({
      goldens,
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
    });

    expect(algorithm.scorer).toBeDefined();
    expect(algorithm._rewriter).toBeDefined();
    expect(typeof algorithm.statusCallback).toBe("function");
  });

  it("forwards status events from the algorithm to displayConfig.statusCallback", () => {
    const algorithm = fakeAlgorithm({
      bestPrompt: prompt,
      report: fakeReport(),
    });
    const statusCallback = vi.fn();

    new PromptOptimizer({
      goldens,
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
      displayConfig: { statusCallback },
    });

    const event: RunnerStatusEvent = {
      type: "start",
      algorithm: "FakeAlgorithm",
      optimizationId: "opt-1",
    };
    algorithm.statusCallback!(event);

    expect(statusCallback).toHaveBeenCalledWith(event);
  });

  it("logs status events to the console only when displayConfig.verbose is true", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const algorithm = fakeAlgorithm({
      bestPrompt: prompt,
      report: fakeReport(),
    });

    new PromptOptimizer({
      goldens,
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
      displayConfig: { verbose: true },
    });
    const event: RunnerStatusEvent = {
      type: "start",
      algorithm: "FakeAlgorithm",
      optimizationId: "opt-1",
    };
    algorithm.statusCallback!(event);

    expect(logSpy).toHaveBeenCalledWith("[prompt-optimizer]", event);
  });

  it("does not log to the console when displayConfig.verbose is false or unset", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const algorithm = fakeAlgorithm({
      bestPrompt: prompt,
      report: fakeReport(),
    });

    new PromptOptimizer({
      goldens,
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
    });
    algorithm.statusCallback!({
      type: "start",
      algorithm: "FakeAlgorithm",
      optimizationId: "opt-1",
    });

    expect(logSpy).not.toHaveBeenCalled();
  });
});

describe("PromptOptimizer.optimize", () => {
  it("resolves goldens via the scorer when none are passed to optimize(), and passes them to algorithm.execute", async () => {
    const report = fakeReport();
    const algorithm = fakeAlgorithm({ bestPrompt: prompt, report });
    const optimizer = new PromptOptimizer({
      goldens,
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
    });

    const best = await optimizer.optimize(prompt);

    expect(algorithm.execute).toHaveBeenCalledWith(prompt, goldens);
    expect(best).toBe(prompt);
    expect(optimizer.optimizationReport).toEqual({
      ...report,
      usage: {
        generationCalls: 0,
        rewriteCalls: 0,
        charsIn: 0,
        charsOut: 0,
      },
    });
  });

  it("uses explicitly passed goldens instead of resolving them from the scorer/dataset", async () => {
    const algorithm = fakeAlgorithm({
      bestPrompt: prompt,
      report: fakeReport(),
    });
    const optimizer = new PromptOptimizer({
      goldens: [{ id: "configured", input: "x", groundTruth: "y" }],
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
    });
    const explicitGoldens: Golden[] = [
      { id: "explicit", input: "a", groundTruth: "b" },
    ];

    await optimizer.optimize(prompt, explicitGoldens);

    expect(algorithm.execute).toHaveBeenCalledWith(prompt, explicitGoldens);
  });

  it("throws when the resolved goldens list is empty, without ever calling algorithm.execute", async () => {
    const algorithm = fakeAlgorithm({
      bestPrompt: prompt,
      report: fakeReport(),
    });
    const optimizer = new PromptOptimizer({
      goldens: [],
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
    });

    await expect(optimizer.optimize(prompt)).rejects.toThrow(
      "[PromptOptimizer] No dataset rows/goldens were provided",
    );
    expect(algorithm.execute).not.toHaveBeenCalled();
  });

  it("throws when an explicitly passed empty goldens array is given, even if the optimizer was configured with a non-empty dataset", async () => {
    const algorithm = fakeAlgorithm({
      bestPrompt: prompt,
      report: fakeReport(),
    });
    const optimizer = new PromptOptimizer({
      goldens,
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
    });

    await expect(optimizer.optimize(prompt, [])).rejects.toThrow(
      "[PromptOptimizer] No dataset rows/goldens were provided",
    );
  });
});

describe("PromptOptimizer.optimizeWithReport", () => {
  it("returns both the best prompt and the stored optimization report together", async () => {
    const report = fakeReport("candidate-2");
    const algorithm = fakeAlgorithm({ bestPrompt: prompt, report });
    const optimizer = new PromptOptimizer({
      goldens,
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
    });

    const result = await optimizer.optimizeWithReport(prompt);

    expect(result.bestPrompt).toBe(prompt);
    expect(result.report).toEqual({
      ...report,
      usage: {
        generationCalls: 0,
        rewriteCalls: 0,
        charsIn: 0,
        charsOut: 0,
      },
    });
    expect(result.report.bestId).toBe("candidate-2");
  });
});

describe("optimizePrompt (free function)", () => {
  it("constructs a PromptOptimizer and returns optimizeWithReport() for the given prompt", async () => {
    const report = fakeReport("candidate-5");
    const algorithm = fakeAlgorithm({ bestPrompt: prompt, report });

    const result = await optimizePrompt({
      prompt,
      goldens,
      modelCallback: vi.fn(),
      optimizerModel: { generate: vi.fn() },
      algorithm,
    });

    expect(algorithm.execute).toHaveBeenCalledWith(prompt, goldens);
    expect(result.bestPrompt).toBe(prompt);
    expect(result.report).toEqual({
      ...report,
      usage: {
        generationCalls: 0,
        rewriteCalls: 0,
        charsIn: 0,
        charsOut: 0,
      },
    });
  });
});
