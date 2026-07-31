import { Rewriter } from "./rewriter";
import { Scorer } from "./scorer";
import { GEPA } from "./algorithms/gepa";
import type {
  AlgorithmExecuteResult,
  AlgorithmRunner,
  ModelCallback,
  OptimizationReport,
  OptimizerModel,
  PromptOptimizerGolden,
  PromptOptimizerOptions,
  RunnerStatusEvent,
} from "./types";
import type { Golden } from "../eval-dataset";
import { Prompt } from "./prompt";

export class PromptOptimizer {
  optimizationReport?: OptimizationReport;

  private readonly scorer: Scorer;
  private readonly rewriter: Rewriter;
  private readonly algorithm: AlgorithmRunner;

  constructor(private readonly options: PromptOptimizerOptions) {
    this.scorer = new Scorer({
      dataset: options.dataset,
      goldens: options.goldens ? normalizeGoldens(options.goldens) : undefined,
      builtInMetrics: options.metrics,
      customMetrics: options.customMetrics,
      localMetrics: options.localMetrics,
      modelCallback: options.modelCallback,
      asyncConfig: options.asyncConfig,
      evalConfig: options.evalConfig,
    });
    const optimizerModel = options.optimizerModel ?? defaultOptimizerModel(options.modelCallback);
    this.rewriter = new Rewriter(optimizerModel, options.mutationConfig);
    this.algorithm = options.algorithm ?? new GEPA();
    this._configureAlgorithm();
  }

  async optimize(prompt: Prompt, goldens?: PromptOptimizerOptions["goldens"]): Promise<Prompt> {
    const resolvedGoldens = goldens
      ? normalizeGoldens(goldens)
      : await this.scorer.resolveGoldens();
    if (resolvedGoldens.length === 0) {
      throw new Error("[PromptOptimizer] No dataset rows/goldens were provided");
    }

    const result = await this.algorithm.execute(prompt, resolvedGoldens);
    this.optimizationReport = result.report;
    return result.bestPrompt;
  }

  async optimizeWithReport(
    prompt: Prompt,
    goldens?: PromptOptimizerOptions["goldens"],
  ): Promise<AlgorithmExecuteResult> {
    const bestPrompt = await this.optimize(prompt, goldens);
    return {
      bestPrompt,
      report: this.optimizationReport!,
    };
  }

  private _configureAlgorithm(): void {
    const callback = (event: RunnerStatusEvent) => {
      this.options.displayConfig?.statusCallback?.(event);
      if (this.options.displayConfig?.verbose) {
        console.log("[prompt-optimizer]", event);
      }
    };

    this.algorithm.scorer = this.scorer;
    this.algorithm._rewriter = this.rewriter;
    this.algorithm.statusCallback = callback;
  }
}

export async function optimizePrompt(
  options: PromptOptimizerOptions & { prompt: Prompt },
): Promise<AlgorithmExecuteResult> {
  const optimizer = new PromptOptimizer(options);
  return optimizer.optimizeWithReport(options.prompt);
}

function normalizeGoldens(goldens: PromptOptimizerGolden[]): Golden[] {
  return goldens.map((golden, index) => ({
    ...golden,
    id: golden.id ?? `golden-${index}`,
  }));
}

function defaultOptimizerModel(modelCallback: ModelCallback): OptimizerModel {
  return {
    generate: (text) =>
      modelCallback(new Prompt({ textTemplate: text }), {
        id: "optimizer-model-default",
        input: text,
        groundTruth: "",
      }),
  };
}
