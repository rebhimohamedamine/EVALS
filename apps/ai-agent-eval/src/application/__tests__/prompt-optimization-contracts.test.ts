import { describe, expect, it } from "vitest";

import {
  createPromptOptimizationReportSchema,
  gepaConfigSchema,
  miprov2ConfigSchema,
  promptOptimizationTargetSchema,
  resolveGepaConfig,
  resolveMiprov2Config,
  toParetoScores,
} from "../../domain/prompt-optimization";
import { resolvePromptOptimizationEngine } from "../prompt-optimization-engine";

describe("prompt optimization Phase 0 contracts", () => {
  describe("when resolving algorithm knobs", () => {
    it("applies DeepEval GEPA defaults", () => {
      expect(gepaConfigSchema.parse({})).toMatchObject({
        iterations: 5,
        paretoSize: 3,
        minibatchSize: 8,
        patience: 3,
        tieBreaker: "prefer_child",
      });
    });

    it("applies DeepEval MIPROv2 defaults", () => {
      expect(miprov2ConfigSchema.parse({})).toMatchObject({
        numCandidates: 10,
        numTrials: 30,
        minibatchSize: 25,
        minibatchFullEvalSteps: 10,
        maxBootstrappedDemos: 4,
        maxLabeledDemos: 4,
        numDemonstrationSets: 5,
        searchStrategy: "tpe",
        epsilon: 0.2,
      });
    });

    it("maps deprecated iterations onto gepa.iterations when unset", () => {
      expect(resolveGepaConfig({ iterations: 7 }).iterations).toBe(7);
      expect(
        resolveGepaConfig({ gepa: { iterations: 3 }, iterations: 7 })
          .iterations,
      ).toBe(3);
    });

    it("maps deprecated iterations onto miprov2.numTrials when unset", () => {
      expect(resolveMiprov2Config({ iterations: 12 }).numTrials).toBe(12);
      expect(
        resolveMiprov2Config({ miprov2: { numTrials: 9 }, iterations: 12 })
          .numTrials,
      ).toBe(9);
    });
  });

  describe("when validating target", () => {
    it("requires connector id", () => {
      const result = promptOptimizationTargetSchema.safeParse({
        type: "connector",
      });
      expect(result.success).toBe(false);
    });

    it("requires agentUrl url", () => {
      const result = promptOptimizationTargetSchema.safeParse({
        type: "agentUrl",
      });
      expect(result.success).toBe(false);
    });

    it("accepts connector with id", () => {
      expect(
        promptOptimizationTargetSchema.parse({
          type: "connector",
          id: "conn-1",
        }),
      ).toEqual({ type: "connector", id: "conn-1" });
    });
  });

  describe("when building paretoScores", () => {
    it("projects aggregate vectors from rich scores", () => {
      expect(
        toParetoScores({
          "candidate-0": [
            {
              goldenId: "g1",
              goldenIndex: 0,
              input: "a",
              actualOutput: "a",
              scoresByMetric: { equals: 1 },
              aggregate: 1,
              metrics: [{ name: "equals", score: 1 }],
            },
            {
              goldenId: "g2",
              goldenIndex: 1,
              input: "b",
              actualOutput: "x",
              scoresByMetric: { equals: 0 },
              aggregate: 0,
              metrics: [{ name: "equals", score: 0 }],
            },
          ],
        }),
      ).toEqual({ "candidate-0": [1, 0] });
    });
  });

  describe("when validating stored reports", () => {
    it("accepts optional paretoScores and engine echo fields", () => {
      const parsed = createPromptOptimizationReportSchema.parse({
        optimizationId: "opt-1",
        algorithm: "GEPA",
        bestId: "candidate-0",
        acceptedIterations: [],
        parents: { "candidate-0": null },
        scores: {},
        prompts: { "candidate-0": { textTemplate: "{{input}}" } },
        paretoScores: { "candidate-0": [1, 0.5] },
        engine: "legacy",
        target: { type: "llm_integration", id: "int-1" },
        gepa: { iterations: 5, paretoSize: 3 },
      });
      expect(parsed.paretoScores?.["candidate-0"]).toEqual([1, 0.5]);
      expect(parsed.engine).toBe("legacy");
    });
  });

  describe("when resolving PROMPT_OPT_ENGINE", () => {
    it("defaults to sdk", () => {
      const previous = process.env.PROMPT_OPT_ENGINE;
      delete process.env.PROMPT_OPT_ENGINE;
      expect(resolvePromptOptimizationEngine()).toBe("sdk");
      expect(resolvePromptOptimizationEngine("sdk")).toBe("sdk");
      expect(resolvePromptOptimizationEngine("LEGACY")).toBe("legacy");
      if (previous === undefined) delete process.env.PROMPT_OPT_ENGINE;
      else process.env.PROMPT_OPT_ENGINE = previous;
    });
  });
});
