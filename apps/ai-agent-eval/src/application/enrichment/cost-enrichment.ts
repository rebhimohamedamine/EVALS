import llmModels from "../../config/llm-models.json";
import type { Trace, TraceStep } from "../../domain/trace";

type ModelPricing = {
  id: string;
  aliases?: string[];
  costPerInputToken: number;
  costPerOutputToken: number;
};

const pricingByKey = new Map<string, ModelPricing>();

for (const model of llmModels.models as ModelPricing[]) {
  pricingByKey.set(normalizeModelKey(model.id), model);
  for (const alias of model.aliases ?? []) {
    pricingByKey.set(normalizeModelKey(alias), model);
  }
}

function normalizeModelKey(model: string): string {
  return model.trim().toLowerCase();
}

export function resolveModelPricing(modelName: string): ModelPricing | null {
  const direct = pricingByKey.get(normalizeModelKey(modelName));
  if (direct) return direct;

  const withoutProvider = modelName.includes("/")
    ? modelName.split("/").pop() ?? modelName
    : modelName;
  return pricingByKey.get(normalizeModelKey(withoutProvider)) ?? null;
}

export function computeStepCostUsd(params: {
  modelName: string;
  promptTokens: number;
  completionTokens: number;
}): number | null {
  const pricing = resolveModelPricing(params.modelName);
  if (!pricing) return null;
  return (
    params.promptTokens * pricing.costPerInputToken +
    params.completionTokens * pricing.costPerOutputToken
  );
}

export function computeTraceCostUsd(trace: Trace): number | null {
  let total = 0;
  let hasPricing = false;

  for (const step of trace.steps) {
    if (!step.tokenUsage) continue;
    const modelName =
      step.type === "llm_call"
        ? step.name
        : String(step.metadata["llm.model_name"] ?? trace.modelName);
    const stepCost = computeStepCostUsd({
      modelName,
      promptTokens: step.tokenUsage.promptTokens,
      completionTokens: step.tokenUsage.completionTokens,
    });
    if (stepCost === null) continue;
    hasPricing = true;
    total += stepCost;
  }

  if (!hasPricing && trace.totalTokenUsage.totalTokens > 0) {
    const fallback = computeStepCostUsd({
      modelName: trace.modelName,
      promptTokens: trace.totalTokenUsage.promptTokens,
      completionTokens: trace.totalTokenUsage.completionTokens,
    });
    if (fallback !== null) {
      hasPricing = true;
      total += fallback;
    }
  }

  return hasPricing ? Number(total.toFixed(8)) : null;
}

export function enrichTraceWithCost(trace: Trace): Trace {
  const costUsd = computeTraceCostUsd(trace);
  if (costUsd === null) return trace;

  return {
    ...trace,
    metadata: {
      ...trace.metadata,
      enrichment: {
        ...(typeof trace.metadata["enrichment"] === "object" &&
        trace.metadata["enrichment"] !== null
          ? (trace.metadata["enrichment"] as Record<string, unknown>)
          : {}),
        costUsd,
        tokenUsage: trace.totalTokenUsage,
        enrichedAt: new Date().toISOString(),
      },
    },
  };
}

export function enrichStepWithCost(step: TraceStep, fallbackModel: string): TraceStep {
  if (!step.tokenUsage) return step;
  const modelName =
    step.type === "llm_call" ? step.name : String(step.metadata["llm.model_name"] ?? fallbackModel);
  const costUsd = computeStepCostUsd({
    modelName,
    promptTokens: step.tokenUsage.promptTokens,
    completionTokens: step.tokenUsage.completionTokens,
  });
  if (costUsd === null) return step;
  return {
    ...step,
    metadata: {
      ...step.metadata,
      costUsd,
    },
  };
}

export function readTraceCostUsd(trace: Trace): number | null {
  const enrichment = trace.metadata["enrichment"];
  if (
    typeof enrichment === "object" &&
    enrichment !== null &&
    "costUsd" in enrichment &&
    typeof (enrichment as { costUsd: unknown }).costUsd === "number"
  ) {
    return (enrichment as { costUsd: number }).costUsd;
  }
  return computeTraceCostUsd(trace);
}
