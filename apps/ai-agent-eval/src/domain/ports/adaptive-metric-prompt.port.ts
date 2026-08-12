// ─── Adaptive Metric Prompt Port (driven side) ───────────────────────────────
// LLM-judge scoring can pull project-specific, calibrated prompt overrides
// (criteria, few-shots, evaluation method, active version ids) per metric.
// The scoring layer depends on this port; AdaptiveMetricStore is the concrete adapter.

import type { AdaptivePromptOverrides } from "../adaptive-metric";

export interface AdaptiveMetricPromptPort {
  resolvePromptOverrides(
    projectId: string,
    metricNames: readonly string[],
  ): Promise<AdaptivePromptOverrides>;
}
