// Shared formatting/scoring helpers for the benchmark detail page and its
// sub-components — single source of truth so BenchmarkRunsView.tsx and
// everything under benchmark-detail/ agree on thresholds and formats.

export function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

export function metricLabel(value: string) {
  if (value === "pass_rate") return "Pass rate";
  if (value === "avg_score") return "Average score";
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

export function relativeTime(value: string) {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const ranges: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  for (const [unit, divisor] of ranges) {
    if (Math.abs(seconds) >= divisor) {
      return formatter.format(Math.round(seconds / divisor), unit);
    }
  }
  return formatter.format(seconds, "second");
}

export function formatLatency(value: number | null) {
  if (value === null) return "—";
  if (value < 1000) return `${Math.round(value)}ms`;
  const totalSeconds = value / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const roundedSeconds = Math.round(totalSeconds);
  const hours = Math.floor(roundedSeconds / 3600);
  const minutes = Math.floor((roundedSeconds % 3600) / 60);
  const seconds = roundedSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds}s`;
}

/** Wall-clock span of the run itself (createdAt → completedAt) — distinct
 *  from the "Average Runtime" stat card, which is the mean per-case latency. */
export function formatDuration(startIso: string, endIso: string | null) {
  if (!endIso) return "In progress";
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function scoreTone(score: number) {
  if (score >= 0.8) return "bg-success-soft text-success";
  if (score >= 0.5) return "bg-warn-soft text-warn";
  return "bg-error-soft text-error";
}

export function scoreTextTone(score: number) {
  if (score >= 0.8) return "text-success";
  if (score >= 0.5) return "text-warn";
  return "text-error";
}
