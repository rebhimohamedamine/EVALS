import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  branchNameFromRef,
  caseChipLabel,
  collectKnownGitRefs,
  computePercentDelta,
  deltaTextClass,
  diffWordSegments,
  displayValue,
  formatDeltaAnnotation,
  formatExperimentDate,
  formatLatencyComparison,
  formatLatencyDuration,
  formatMetricValue,
  formatPercentDelta,
  formatRelativeTime,
  formatScoreDisplay,
  formatSignedDelta,
  formatVariantRefDisplay,
  hasCommitMetadata,
  isDeltaImprovement,
  isGitSha,
  shortSha,
  truncateCommitMessage,
  variantRefLabel,
  winnerLabel,
} from "../experiment-utils";
import type { ExperimentRunVariant } from "@/types/repository-experiments";

function makeVariant(overrides: Partial<ExperimentRunVariant> = {}): ExperimentRunVariant {
  return {
    variantId: "variant-1",
    label: "Variant",
    gitRef: "refs/heads/main",
    gitSha: "abcdef1234567890",
    commitMessage: null,
    authorName: null,
    committedAt: null,
    status: "completed",
    result: null,
    errorMessage: null,
    ...overrides,
  };
}

describe("shortSha", () => {
  it("returns an em dash for an empty value", () => {
    expect(shortSha("")).toBe("—");
  });

  it("truncates to the default length of 7", () => {
    expect(shortSha("abcdef1234567890")).toBe("abcdef1");
  });

  it("truncates to a custom length", () => {
    expect(shortSha("abcdef1234567890", 4)).toBe("abcd");
  });

  it("returns the whole string when shorter than the requested length", () => {
    expect(shortSha("abc", 7)).toBe("abc");
  });
});

describe("isGitSha", () => {
  it("matches a 7-40 char hex string", () => {
    expect(isGitSha("abcdef1")).toBe(true);
    expect(isGitSha("a".repeat(40))).toBe(true);
    expect(isGitSha("a".repeat(41))).toBe(false); // longer than 40 chars
  });

  it("matches uppercase hex", () => {
    expect(isGitSha("ABCDEF1")).toBe(true);
  });

  it("rejects branch-like names", () => {
    expect(isGitSha("main")).toBe(false);
    expect(isGitSha("feature/foo")).toBe(false);
  });

  it("rejects shas shorter than 7 characters", () => {
    expect(isGitSha("abc12")).toBe(false);
  });

  it("trims surrounding whitespace before testing", () => {
    expect(isGitSha("  abcdef1  ")).toBe(true);
  });
});

describe("branchNameFromRef", () => {
  it("strips the refs/heads/ prefix", () => {
    expect(branchNameFromRef("refs/heads/main")).toBe("main");
  });

  it("returns null for HEAD", () => {
    expect(branchNameFromRef("HEAD")).toBeNull();
  });

  it("returns null for an empty ref", () => {
    expect(branchNameFromRef("   ")).toBeNull();
  });

  it("returns null for tag refs", () => {
    expect(branchNameFromRef("refs/tags/v1.0.0")).toBeNull();
  });

  it("returns null for a bare git sha", () => {
    expect(branchNameFromRef("abcdef1")).toBeNull();
  });

  it("returns the ref unchanged when it's already a plain branch name", () => {
    expect(branchNameFromRef("feature/foo")).toBe("feature/foo");
  });
});

describe("truncateCommitMessage", () => {
  it("returns the trimmed first line when within the max length", () => {
    expect(truncateCommitMessage("  Fix the bug  \nmore body text")).toBe("Fix the bug");
  });

  it("truncates and appends an ellipsis when the first line is too long", () => {
    const long = "a".repeat(50);
    const result = truncateCommitMessage(long, 40);
    expect(result).toHaveLength(40);
    expect(result.endsWith("…")).toBe(true);
    expect(result).toBe(`${"a".repeat(39)}…`);
  });

  it("returns the message unchanged when exactly at the max length", () => {
    const exact = "a".repeat(40);
    expect(truncateCommitMessage(exact, 40)).toBe(exact);
  });
});

describe("formatVariantRefDisplay", () => {
  it("prefers a branch name when the ref resolves to one", () => {
    const variant = makeVariant({ gitRef: "refs/heads/feature/foo", gitSha: "abcdef1234567890" });
    expect(formatVariantRefDisplay(variant)).toEqual({
      primary: "feature/foo",
      secondary: "abcdef1",
      tooltip: "abcdef1234567890",
      format: "branch-sha",
    });
  });

  it("falls back to a truncated commit message when there is no branch", () => {
    const variant = makeVariant({
      gitRef: "abcdef1234567890",
      gitSha: "abcdef1234567890",
      commitMessage: "Improve the retrieval pipeline",
    });
    expect(formatVariantRefDisplay(variant)).toEqual({
      primary: "Improve the retrieval pipeline",
      secondary: null,
      tooltip: "abcdef1234567890",
      format: "message-only",
    });
  });

  it("falls back to 'Unknown ref' when there is no branch or commit message", () => {
    const variant = makeVariant({ gitRef: "abcdef1234567890", gitSha: "", commitMessage: null });
    const display = formatVariantRefDisplay(variant);
    expect(display.primary).toBe("Unknown ref");
    expect(display.tooltip).toBeNull();
    expect(display.format).toBe("message-only");
  });
});

describe("variantRefLabel", () => {
  it("joins branch and short sha with a dot separator", () => {
    const variant = makeVariant({ gitRef: "refs/heads/main", gitSha: "abcdef1234567890" });
    expect(variantRefLabel(variant)).toBe("main · abcdef1");
  });

  it("returns only the primary value for message-only variants", () => {
    const variant = makeVariant({
      gitRef: "abcdef1234567890",
      gitSha: "abcdef1234567890",
      commitMessage: "Refactor scoring",
    });
    expect(variantRefLabel(variant)).toBe("Refactor scoring");
  });
});

describe("hasCommitMetadata", () => {
  it("is false when nothing is populated", () => {
    expect(hasCommitMetadata(makeVariant())).toBe(false);
  });

  it("is false when fields are whitespace-only", () => {
    expect(hasCommitMetadata(makeVariant({ commitMessage: "   ", authorName: "  " }))).toBe(false);
  });

  it("is true when a commit message is present", () => {
    expect(hasCommitMetadata(makeVariant({ commitMessage: "Fix bug" }))).toBe(true);
  });

  it("is true when only an author name is present", () => {
    expect(hasCommitMetadata(makeVariant({ authorName: "Jane Doe" }))).toBe(true);
  });
});

describe("formatExperimentDate", () => {
  it("returns 'Not completed' for a null value", () => {
    expect(formatExperimentDate(null)).toBe("Not completed");
  });

  it("formats an ISO date using the same Intl configuration", () => {
    const iso = "2024-03-15T18:30:00.000Z";
    const expected = new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(iso));
    expect(formatExperimentDate(iso)).toBe(expected);
  });
});

describe("formatRelativeTime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-06-01T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'Unknown' for a null value", () => {
    expect(formatRelativeTime(null)).toBe("Unknown");
  });

  it("returns the raw value when it cannot be parsed", () => {
    expect(formatRelativeTime("not-a-date")).toBe("not-a-date");
  });

  it("returns 'Just now' for timestamps under a minute old", () => {
    expect(formatRelativeTime("2024-06-01T11:59:45.000Z")).toBe("Just now");
  });

  it("formats minutes ago", () => {
    expect(formatRelativeTime("2024-06-01T11:55:00.000Z")).toBe("5m ago");
  });

  it("formats hours ago", () => {
    expect(formatRelativeTime("2024-06-01T09:00:00.000Z")).toBe("3h ago");
  });

  it("formats days ago", () => {
    expect(formatRelativeTime("2024-05-22T12:00:00.000Z")).toBe("10d ago");
  });

  it("falls back to the full date beyond 30 days", () => {
    const iso = "2024-01-01T12:00:00.000Z";
    expect(formatRelativeTime(iso)).toBe(formatExperimentDate(iso));
  });
});

describe("formatMetricValue", () => {
  it("returns an em dash for null, undefined, or NaN", () => {
    expect(formatMetricValue(null)).toBe("—");
    expect(formatMetricValue(undefined)).toBe("—");
    expect(formatMetricValue(Number.NaN)).toBe("—");
  });

  it("formats rate metrics as a percentage", () => {
    expect(formatMetricValue(0.4567, "successRate")).toBe("45.7%");
  });

  it("formats cost metrics with 4 decimal places", () => {
    expect(formatMetricValue(0.12345, "costUsd")).toBe("$0.1235");
  });

  it("formats latency metrics in milliseconds", () => {
    expect(formatMetricValue(123.456, "latencyMs")).toBe("123 ms");
  });

  it("uses toLocaleString for integer values without a special metric", () => {
    expect(formatMetricValue(2048)).toBe("2,048");
  });

  it("formats non-integer values with 2 decimal places", () => {
    expect(formatMetricValue(3.14159)).toBe("3.14");
  });
});

describe("formatSignedDelta", () => {
  it("returns an em dash for null", () => {
    expect(formatSignedDelta(null)).toBe("—");
  });

  it("prefixes positive values with a plus sign", () => {
    expect(formatSignedDelta(5)).toBe("+5");
  });

  it("does not double up the sign for negative values", () => {
    expect(formatSignedDelta(-5)).toBe("-5");
  });
});

describe("computePercentDelta", () => {
  it("returns null when baseline or delta is missing", () => {
    expect(computePercentDelta(null, 5)).toBeNull();
    expect(computePercentDelta(10, null)).toBeNull();
  });

  it("returns null when baseline or delta is NaN", () => {
    expect(computePercentDelta(Number.NaN, 5)).toBeNull();
  });

  it("returns null when the baseline is below the minimum threshold for its kind", () => {
    expect(computePercentDelta(0.5, 10, "latencyMs")).toBeNull();
  });

  it("computes the percentage change for a normal baseline", () => {
    expect(computePercentDelta(200, 50)).toBe(25);
  });

  it("uses the default minimum baseline of 0.001", () => {
    expect(computePercentDelta(0.0001, 10)).toBeNull();
    expect(computePercentDelta(0.01, 0.01)).toBe(100);
  });
});

describe("formatPercentDelta", () => {
  it("returns null for null or NaN", () => {
    expect(formatPercentDelta(null)).toBeNull();
    expect(formatPercentDelta(Number.NaN)).toBeNull();
  });

  it("caps large positive deltas at >1000%", () => {
    expect(formatPercentDelta(1500)).toBe("+>1000%");
  });

  it("formats a normal positive delta", () => {
    expect(formatPercentDelta(12.4)).toBe("+12%");
  });

  it("formats a normal negative delta without a double sign", () => {
    expect(formatPercentDelta(-12.4)).toBe("-12%");
  });
});

describe("formatLatencyDuration", () => {
  it("returns an em dash for null/undefined/NaN", () => {
    expect(formatLatencyDuration(null)).toBe("—");
    expect(formatLatencyDuration(undefined)).toBe("—");
    expect(formatLatencyDuration(Number.NaN)).toBe("—");
  });

  it("formats sub-second durations in milliseconds", () => {
    expect(formatLatencyDuration(456.7)).toBe("456.7ms");
  });

  it("formats durations under 10s with 2 decimal places", () => {
    expect(formatLatencyDuration(4500)).toBe("4.50s");
  });

  it("formats durations at or above 10s with 1 decimal place", () => {
    expect(formatLatencyDuration(12345)).toBe("12.3s");
  });
});

describe("formatLatencyComparison", () => {
  it("returns null when either side is missing", () => {
    expect(formatLatencyComparison({ baselineMs: null, candidateMs: 100 })).toBeNull();
    expect(formatLatencyComparison({ baselineMs: 100, candidateMs: undefined })).toBeNull();
  });

  it("reports no change when the values are identical", () => {
    const result = formatLatencyComparison({ baselineMs: 500, candidateMs: 500 });
    expect(result).toMatchObject({ annotation: "no change", delta: 0 });
  });

  it("reports a faster candidate with a negative delta", () => {
    const result = formatLatencyComparison({ baselineMs: 1000, candidateMs: 400 });
    expect(result?.delta).toBe(-600);
    expect(result?.annotation).toContain("faster");
    expect(result?.annotation.startsWith("-")).toBe(true);
  });

  it("reports a slower candidate with a positive delta", () => {
    const result = formatLatencyComparison({ baselineMs: 400, candidateMs: 1000 });
    expect(result?.delta).toBe(600);
    expect(result?.annotation).toContain("slower");
    expect(result?.annotation.startsWith("+")).toBe(true);
  });
});

describe("formatScoreDisplay", () => {
  it("returns a placeholder for null/undefined/NaN", () => {
    expect(formatScoreDisplay(null)).toBe("Score: —");
    expect(formatScoreDisplay(undefined)).toBe("Score: —");
    expect(formatScoreDisplay(Number.NaN)).toBe("Score: —");
  });

  it("formats boundary scores of 0 and 1 as fractions", () => {
    expect(formatScoreDisplay(0)).toBe("Score: 0/1");
    expect(formatScoreDisplay(1)).toBe("Score: 1/1");
  });

  it("formats scores between 0 and 1 as a percentage", () => {
    expect(formatScoreDisplay(0.42)).toBe("Score: 42%");
  });

  it("formats scores outside the 0-1 range with 2 decimals", () => {
    expect(formatScoreDisplay(2.5)).toBe("Score: 2.50");
  });
});

describe("caseChipLabel", () => {
  it("uses metadata.label when present", () => {
    expect(caseChipLabel({ caseId: "1", metadata: { label: " Case Alpha " } }, 0)).toBe("Case Alpha");
  });

  it("falls back to metadata.name", () => {
    expect(caseChipLabel({ caseId: "1", metadata: { name: "Beta" } }, 1)).toBe("Beta");
  });

  it("falls back to a positional label when no metadata is present", () => {
    expect(caseChipLabel({ caseId: "1" }, 3)).toBe("Case 4");
  });

  it("falls back to a positional label when metadata values are blank", () => {
    expect(caseChipLabel({ caseId: "1", metadata: { label: "   " } }, 4)).toBe("Case 5");
  });
});

describe("isDeltaImprovement", () => {
  it("returns null when delta is null or zero", () => {
    expect(isDeltaImprovement(null)).toBeNull();
    expect(isDeltaImprovement(0)).toBeNull();
  });

  it("treats a negative delta as improvement when lower is better", () => {
    expect(isDeltaImprovement(-5, "lower_is_better")).toBe(true);
    expect(isDeltaImprovement(5, "lower_is_better")).toBe(false);
  });

  it("treats a positive delta as improvement when higher is better", () => {
    expect(isDeltaImprovement(5, "higher_is_better")).toBe(true);
    expect(isDeltaImprovement(-5, "higher_is_better")).toBe(false);
  });

  it("supports the shorthand 'lower' and 'higher' directions", () => {
    expect(isDeltaImprovement(-5, "lower")).toBe(true);
    expect(isDeltaImprovement(5, "higher")).toBe(true);
  });
});

describe("deltaTextClass", () => {
  it("returns the neutral class for null or zero delta", () => {
    expect(deltaTextClass(null)).toBe("text-gray-500");
    expect(deltaTextClass(0)).toBe("text-gray-500");
  });

  it("returns the emerald class for an improvement", () => {
    expect(deltaTextClass(-5, "lower_is_better")).toBe("text-emerald-700");
  });

  it("returns the red class for a regression", () => {
    expect(deltaTextClass(5, "lower_is_better")).toBe("text-red-600");
  });
});

describe("formatDeltaAnnotation", () => {
  it("reports unavailable when delta is null", () => {
    expect(formatDeltaAnnotation({ label: "Latency", delta: null })).toBe("Latency: unavailable");
  });

  it("reports no change when delta is zero", () => {
    expect(formatDeltaAnnotation({ label: "Latency", delta: 0 })).toBe("Latency: no change");
  });

  it("reports 'better' for an improvement regardless of unit", () => {
    const result = formatDeltaAnnotation({ label: "Latency", delta: -200, unit: "latency" });
    expect(result).toContain("better");
    expect(result.startsWith("Latency: -200ms better")).toBe(true);
  });

  it("reports 'slower' for a latency regression", () => {
    const result = formatDeltaAnnotation({ label: "Latency", delta: 200, unit: "latency" });
    expect(result).toContain("slower");
  });

  it("reports 'worse' for a non-latency regression", () => {
    const result = formatDeltaAnnotation({ label: "Tokens", delta: 50 });
    expect(result).toContain("worse");
  });

  it("includes a percent annotation when deltaPct is provided", () => {
    const result = formatDeltaAnnotation({ label: "Tokens", delta: -50, deltaPct: -10 });
    expect(result).toBe("Tokens: -50 better (-10%)");
  });
});

describe("displayValue", () => {
  it("returns an em dash for null, undefined, or empty string", () => {
    expect(displayValue(null)).toBe("—");
    expect(displayValue(undefined)).toBe("—");
    expect(displayValue("")).toBe("—");
  });

  it("returns strings unchanged", () => {
    expect(displayValue("hello")).toBe("hello");
  });

  it("serializes non-string values as pretty JSON", () => {
    expect(displayValue({ a: 1 })).toBe(JSON.stringify({ a: 1 }, null, 2));
    expect(displayValue(42)).toBe("42");
  });
});

describe("diffWordSegments", () => {
  it("marks words missing from the compare text as removed", () => {
    const { baseSegments } = diffWordSegments("hello world", "hello there");
    const removed = baseSegments.filter((segment) => segment.kind === "removed");
    expect(removed.map((segment) => segment.text)).toEqual(["world"]);
  });

  it("marks words missing from the base text as added", () => {
    const { compareSegments } = diffWordSegments("hello world", "hello there");
    const added = compareSegments.filter((segment) => segment.kind === "added");
    expect(added.map((segment) => segment.text)).toEqual(["there"]);
  });

  it("marks shared words as unchanged", () => {
    const { baseSegments, compareSegments } = diffWordSegments("hello world", "hello world");
    expect(baseSegments.every((segment) => segment.kind === "same")).toBe(true);
    expect(compareSegments.every((segment) => segment.kind === "same")).toBe(true);
  });
});

describe("collectKnownGitRefs", () => {
  it("always includes the default refs", () => {
    const refs = collectKnownGitRefs([]);
    expect(refs).toEqual(["develop", "HEAD", "main", "master"].sort((a, b) => a.localeCompare(b)));
  });

  it("adds branch names discovered from run variants", () => {
    const refs = collectKnownGitRefs([
      { variants: [makeVariant({ gitRef: "refs/heads/feature/foo" })] },
    ]);
    expect(refs).toContain("feature/foo");
  });

  it("adds bare, non-sha refs that aren't under refs/heads", () => {
    const refs = collectKnownGitRefs([{ variants: [makeVariant({ gitRef: "release/1.0" })] }]);
    expect(refs).toContain("release/1.0");
  });

  it("excludes git shas from the collected refs", () => {
    const refs = collectKnownGitRefs([{ variants: [makeVariant({ gitRef: "abcdef1234567890" })] }]);
    expect(refs).not.toContain("abcdef1234567890");
  });

  it("returns a sorted, de-duplicated list", () => {
    const refs = collectKnownGitRefs(
      [{ variants: [makeVariant({ gitRef: "refs/heads/main" })] }],
      ["main"],
    );
    expect(refs.filter((ref) => ref === "main")).toHaveLength(1);
    expect(refs).toEqual([...refs].sort((a, b) => a.localeCompare(b)));
  });
});

describe("winnerLabel", () => {
  it("maps known winner values to display labels", () => {
    expect(winnerLabel("baseline")).toBe("Base");
    expect(winnerLabel("candidate")).toBe("Compare");
    expect(winnerLabel("tie")).toBe("Tie");
  });

  it("falls back to Inconclusive for any other value", () => {
    expect(winnerLabel("inconclusive")).toBe("Inconclusive");
    expect(winnerLabel("something-else")).toBe("Inconclusive");
  });
});
