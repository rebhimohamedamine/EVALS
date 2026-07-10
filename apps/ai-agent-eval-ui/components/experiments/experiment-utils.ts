import type { ExperimentRunVariant } from "@/types/repository-experiments";

const GIT_SHA_PATTERN = /^[0-9a-f]{7,40}$/i;

const MIN_PERCENT_BASELINE = {
  latencyMs: 1,
  tokens: 1,
  default: 0.001,
} as const;

export function shortSha(value: string, length = 7) {
  if (!value) return "—";
  return value.slice(0, length);
}

export function isGitSha(value: string) {
  return GIT_SHA_PATTERN.test(value.trim());
}

export function branchNameFromRef(gitRef: string): string | null {
  const normalized = gitRef.trim();
  if (!normalized || normalized === "HEAD") return null;
  if (normalized.startsWith("refs/heads/")) {
    return normalized.replace(/^refs\/heads\//, "");
  }
  if (normalized.startsWith("refs/tags/")) return null;
  if (isGitSha(normalized)) return null;
  return normalized.replace(/^refs\/heads\//, "");
}

export function truncateCommitMessage(message: string, maxLength = 40) {
  const firstLine = message.split("\n")[0]?.trim() ?? "";
  if (firstLine.length <= maxLength) return firstLine;
  return `${firstLine.slice(0, maxLength - 1)}…`;
}

export type VariantRefDisplay = {
  primary: string;
  secondary: string | null;
  tooltip: string | null;
  format: "branch-sha" | "message-only";
};

export function formatVariantRefDisplay(variant: ExperimentRunVariant): VariantRefDisplay {
  const branch = branchNameFromRef(variant.gitRef);
  const sha = shortSha(variant.gitSha);
  const fullSha = variant.gitSha?.trim() || null;

  if (branch) {
    return {
      primary: branch,
      secondary: sha,
      tooltip: fullSha,
      format: "branch-sha",
    };
  }

  const message = variant.commitMessage?.trim()
    ? truncateCommitMessage(variant.commitMessage)
    : null;

  return {
    primary: message ?? "Unknown ref",
    secondary: null,
    tooltip: fullSha,
    format: "message-only",
  };
}

export function variantRefLabel(variant: ExperimentRunVariant) {
  const display = formatVariantRefDisplay(variant);
  if (display.format === "branch-sha" && display.secondary) {
    return `${display.primary} · ${display.secondary}`;
  }
  return display.primary;
}

export function hasCommitMetadata(variant: ExperimentRunVariant) {
  return Boolean(
    variant.commitMessage?.trim() ||
      variant.authorName?.trim() ||
      variant.committedAt,
  );
}

export function formatExperimentDate(value: string | null) {
  if (!value) return "Not completed";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

export function formatRelativeTime(value: string | null) {
  if (!value) return "Unknown";
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return value;

  const diffMs = Date.now() - timestamp;
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  if (diffMinutes < 1) return "Just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return formatExperimentDate(value);
}

export function formatMetricValue(value: number | null | undefined, metric?: string) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (metric?.toLowerCase().includes("rate")) return `${(value * 100).toFixed(1)}%`;
  if (metric?.toLowerCase().includes("cost")) return `$${value.toFixed(4)}`;
  if (metric?.toLowerCase().includes("latency") || metric?.toLowerCase().includes("ms")) {
    return `${value.toFixed(0)} ms`;
  }
  if (Number.isInteger(value)) return value.toLocaleString();
  return value.toFixed(2);
}

export function formatSignedDelta(value: number | null, metric?: string) {
  if (value === null) return "—";
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${formatMetricValue(value, metric)}`;
}

export function computePercentDelta(
  baseline: number | null | undefined,
  delta: number | null | undefined,
  kind: keyof typeof MIN_PERCENT_BASELINE = "default",
) {
  if (
    baseline == null ||
    delta == null ||
    Number.isNaN(baseline) ||
    Number.isNaN(delta)
  ) {
    return null;
  }

  const minBaseline = MIN_PERCENT_BASELINE[kind];
  if (Math.abs(baseline) < minBaseline) return null;

  return (delta / baseline) * 100;
}

export function formatPercentDelta(value: number | null) {
  if (value === null || Number.isNaN(value)) return null;
  const abs = Math.abs(value);
  if (abs > 1000) {
    const prefix = value > 0 ? "+" : "-";
    return `${prefix}>1000%`;
  }
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(0)}%`;
}

export function formatLatencyDuration(ms: number | null | undefined) {
  if (ms == null || Number.isNaN(ms)) return "—";
  if (ms >= 1000) {
    const seconds = ms / 1000;
    return seconds >= 10 ? `${seconds.toFixed(1)}s` : `${seconds.toFixed(2)}s`;
  }
  return `${ms.toFixed(1)}ms`;
}

function formatLatencyDeltaMagnitude(ms: number) {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms.toFixed(0)}ms`;
}

export function formatLatencyComparison(input: {
  baselineMs: number | null | undefined;
  candidateMs: number | null | undefined;
}) {
  const { baselineMs, candidateMs } = input;
  if (baselineMs == null || candidateMs == null) return null;

  const delta = candidateMs - baselineMs;
  const deltaPct = computePercentDelta(baselineMs, delta, "latencyMs");
  const pct = formatPercentDelta(deltaPct);

  if (delta === 0) {
    return {
      values: `${formatLatencyDuration(baselineMs)} vs ${formatLatencyDuration(candidateMs)}`,
      annotation: "no change",
      delta,
      deltaPct,
    };
  }

  const improved = delta < 0;
  const directionWord = improved ? "faster" : "slower";
  const sign = delta > 0 ? "+" : "-";
  const magnitude = formatLatencyDeltaMagnitude(Math.abs(delta));

  return {
    values: `${formatLatencyDuration(baselineMs)} vs ${formatLatencyDuration(candidateMs)}`,
    annotation: `${sign}${magnitude} ${directionWord}${pct ? ` (${pct})` : ""}`,
    delta,
    deltaPct,
  };
}

export function formatScoreDisplay(score: number | null | undefined) {
  if (score == null || Number.isNaN(score)) return "Score: —";
  if (score === 0 || score === 1) return `Score: ${score}/1`;
  if (score >= 0 && score <= 1) return `Score: ${(score * 100).toFixed(0)}%`;
  return `Score: ${score.toFixed(2)}`;
}

export function caseChipLabel(
  item: { caseId: string; metadata?: Record<string, unknown> },
  index: number,
) {
  const metadataLabel = item.metadata?.label ?? item.metadata?.name ?? item.metadata?.title;
  if (typeof metadataLabel === "string" && metadataLabel.trim()) {
    return metadataLabel.trim();
  }
  return `Case ${index + 1}`;
}

export type MetricDirection = "higher_is_better" | "lower_is_better" | "higher" | "lower";

export function isDeltaImprovement(
  delta: number | null,
  direction: MetricDirection = "lower_is_better",
) {
  if (delta === null || delta === 0) return null;
  const lowerIsBetter =
    direction === "lower_is_better" || direction === "lower";
  return lowerIsBetter ? delta < 0 : delta > 0;
}

export function deltaTextClass(
  delta: number | null,
  direction: MetricDirection = "lower_is_better",
) {
  if (delta === null || delta === 0) return "text-gray-500";
  const improved = isDeltaImprovement(delta, direction);
  return improved ? "text-emerald-700" : "text-red-600";
}

export function formatDeltaAnnotation(input: {
  label: string;
  delta: number | null;
  deltaPct?: number | null;
  direction?: MetricDirection;
  unit?: string;
}) {
  const { label, delta, deltaPct, direction = "lower_is_better", unit } = input;
  if (delta === null) return `${label}: unavailable`;

  const improved = isDeltaImprovement(delta, direction);
  const magnitude =
    unit === "latency"
      ? formatLatencyDeltaMagnitude(Math.abs(delta))
      : Math.abs(delta).toLocaleString();
  const directionWord =
    delta === 0 ? "unchanged" : improved ? "better" : unit === "latency" ? "slower" : "worse";
  const pct = formatPercentDelta(deltaPct ?? null);

  if (delta === 0) return `${label}: no change`;
  return `${label}: ${delta > 0 ? "+" : "-"}${magnitude} ${directionWord}${pct ? ` (${pct})` : ""}`;
}

export function displayValue(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

export type DiffSegment = { text: string; kind: "same" | "added" | "removed" };

function tokenize(text: string) {
  return text.split(/(\s+)/).filter((part) => part.length > 0);
}

export function diffWordSegments(baseText: string, compareText: string) {
  const baseTokens = tokenize(baseText);
  const compareTokens = tokenize(compareText);
  const baseSet = new Set(baseTokens.filter((token) => token.trim()));
  const compareSet = new Set(compareTokens.filter((token) => token.trim()));

  const baseSegments: DiffSegment[] = baseTokens.map((token) => ({
    text: token,
    kind: token.trim() && !compareSet.has(token) ? "removed" : "same",
  }));
  const compareSegments: DiffSegment[] = compareTokens.map((token) => ({
    text: token,
    kind: token.trim() && !baseSet.has(token) ? "added" : "same",
  }));

  return { baseSegments, compareSegments };
}

export function collectKnownGitRefs(
  runs: Array<{ variants: ExperimentRunVariant[] }>,
  defaults: string[] = ["main", "master", "HEAD", "develop"],
) {
  const refs = new Set(defaults);
  for (const run of runs) {
    for (const variant of run.variants) {
      const branch = branchNameFromRef(variant.gitRef);
      if (branch) {
        refs.add(branch);
        continue;
      }
      const normalized = variant.gitRef.replace(/^refs\/heads\//, "").trim();
      if (normalized && !isGitSha(normalized)) refs.add(normalized);
    }
  }
  return [...refs].sort((left, right) => left.localeCompare(right));
}

export function winnerLabel(winner: string) {
  switch (winner) {
    case "baseline":
      return "Base";
    case "candidate":
      return "Compare";
    case "tie":
      return "Tie";
    default:
      return "Inconclusive";
  }
}
