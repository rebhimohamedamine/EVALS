/**
 * Prompt optimization execution engine.
 *
 * Phase 3+: always the DeepEval-faithful SDK path
 * (`prompt-optimization-sdk-runner.ts`). `legacy` is accepted on the wire for
 * old clients but remapped to `sdk` with a warning.
 */
export type PromptOptimizationEngine = "legacy" | "sdk";

export function resolvePromptOptimizationEngine(
  override?: string | null,
): PromptOptimizationEngine {
  const raw = (override ?? process.env.PROMPT_OPT_ENGINE ?? "sdk")
    .trim()
    .toLowerCase();
  if (raw === "legacy") return "legacy";
  return "sdk";
}

export function isSdkPromptOptimizationEngineEnabled(): boolean {
  return resolvePromptOptimizationEngine() !== "legacy";
}
