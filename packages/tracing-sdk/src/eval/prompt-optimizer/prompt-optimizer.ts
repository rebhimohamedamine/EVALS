import { Rewriter } from "./rewriter";
import { Scorer } from "./scorer";
import type {
  AlgorithmExecuteResult,
  OptimizationReport,
  PromptOptimizerOptions,
  RunnerStatusEvent,
} from "./types";
import type { Prompt } from "./prompt";

export class PromptOptimizer {
  optimizationReport?: OptimizationReport;

  private readonly scorer: Scorer;
  private readonly rewriter: Rewriter;

  constructor(private readonly options: PromptOptimizerOptions) {
    this.scorer = new Scorer({
      dataset: options.dataset,
      goldens: options.goldens,
      builtInMetrics: options.metrics,
      customMetrics: options.customMetrics,
      localMetrics: options.localMetrics,
      modelCallback: options.modelCallback,
      asyncConfig: options.asyncConfig,
      evalConfig: options.evalConfig,
    });
    this.rewriter = new Rewriter(options.optimizerModel, options.mutationConfig);
    this._configureAlgorithm();
  }

  async optimize(prompt: Prompt, goldens?: PromptOptimizerOptions["goldens"]): Promise<Prompt> {
    const resolvedGoldens = goldens ?? (await this.scorer.resolveGoldens());
    if (resolvedGoldens.length === 0) {
      throw new Error("[PromptOptimizer] No dataset rows/goldens were provided");
    }

    const result = await this.options.algorithm.execute(prompt, resolvedGoldens);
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

    this.options.algorithm.scorer = this.scorer;
    this.options.algorithm._rewriter = this.rewriter;
    this.options.algorithm.statusCallback = callback;
  }
}

export async function optimizePrompt(
  options: PromptOptimizerOptions & { prompt: Prompt },
): Promise<AlgorithmExecuteResult> {
  const optimizer = new PromptOptimizer(options);
  return optimizer.optimizeWithReport(options.prompt);
}
