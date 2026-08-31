import { Rewriter } from "./rewriter";
import { Scorer } from "./scorer";
import { GEPA } from "./algorithms/gepa";
import type {
  AlgorithmExecuteResult,
  AlgorithmRunner,
  ModelCallback,
  OptimizationReport,
  OptimizationUsage,
  OptimizerModel,
  PromptOptimizerGolden,
  PromptOptimizerOptions,
  RunnerStatusEvent,
} from "./types";
import type { Golden } from "../eval-dataset";
import { Prompt } from "./prompt";

export class BudgetExceededError extends Error {
  readonly code = "budget_exceeded";

  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

export class PromptOptimizer {
  optimizationReport?: OptimizationReport;

  private readonly scorer: Scorer;
  private readonly rewriter: Rewriter;
  private readonly algorithm: AlgorithmRunner;
  private readonly usage: OptimizationUsage = {
    generationCalls: 0,
    rewriteCalls: 0,
    charsIn: 0,
    charsOut: 0,
  };

  constructor(private readonly options: PromptOptimizerOptions) {
    const modelCallback = this.wrapModelCallback(options.modelCallback);
    const optimizerModel = this.wrapOptimizerModel(
      options.optimizerModel ?? defaultOptimizerModel(options.modelCallback),
    );
    this.scorer = new Scorer({
      dataset: options.dataset,
      goldens: options.goldens ? normalizeGoldens(options.goldens) : undefined,
      builtInMetrics: options.metrics,
      customMetrics: options.customMetrics,
      localMetrics: options.localMetrics,
      modelCallback,
      asyncConfig: options.asyncConfig,
      evalConfig: options.evalConfig,
      optimizerModel,
    });
    this.rewriter = new Rewriter(optimizerModel, options.mutationConfig);
    this.algorithm = options.algorithm ?? new GEPA();
    this._configureAlgorithm();
  }

  async optimize(
    prompt: Prompt,
    goldens?: PromptOptimizerOptions["goldens"],
  ): Promise<Prompt> {
    const resolvedGoldens = goldens
      ? normalizeGoldens(goldens)
      : await this.scorer.resolveGoldens();
    if (resolvedGoldens.length === 0) {
      throw new Error(
        "[PromptOptimizer] No dataset rows/goldens were provided",
      );
    }

    const result = await this.algorithm.execute(prompt, resolvedGoldens);
    this.optimizationReport = {
      ...result.report,
      usage: { ...this.usage },
    };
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

  getUsage(): OptimizationUsage {
    return { ...this.usage };
  }

  private wrapModelCallback(callback: ModelCallback): ModelCallback {
    return async (prompt, golden) => {
      this.assertGenerationBudget();
      this.usage.generationCalls += 1;
      const rendered = prompt.toText();
      this.usage.charsIn += rendered.length + (golden.input?.length ?? 0);
      const output = await callback(prompt, golden);
      this.usage.charsOut += output.length;
      return output;
    };
  }

  private wrapOptimizerModel(model: OptimizerModel): OptimizerModel {
    return {
      generate: async (text) => {
        this.assertRewriteBudget();
        this.usage.rewriteCalls += 1;
        this.usage.charsIn += text.length;
        const output = await model.generate(text);
        this.usage.charsOut += output.length;
        return output;
      },
    };
  }

  private assertGenerationBudget(): void {
    const max = this.options.budget?.maxGenerationCalls;
    if (max != null && this.usage.generationCalls >= max) {
      throw new BudgetExceededError(
        `Generation budget exceeded (${max} calls).`,
      );
    }
  }

  private assertRewriteBudget(): void {
    const max = this.options.budget?.maxRewriteCalls;
    if (max != null && this.usage.rewriteCalls >= max) {
      throw new BudgetExceededError(`Rewrite budget exceeded (${max} calls).`);
    }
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
