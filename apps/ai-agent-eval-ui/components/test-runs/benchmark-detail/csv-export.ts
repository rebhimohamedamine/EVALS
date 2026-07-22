import type { BenchmarkRunDetail } from "@/types/evaluation-run-series";

function escapeCsvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Exports whatever cases the caller passes in — the caller is expected to
 *  pass the currently-filtered list, so Export reflects what's on screen. */
export function exportCasesToCsv(cases: BenchmarkRunDetail["cases"], filename: string) {
  const headers = [
    "#",
    "Question",
    "Predicted SQL",
    "Ground Truth SQL",
    "Result",
    "Score",
    "Latency (ms)",
    "Difficulty",
    "Domain",
  ];
  const rows = cases.map((item) => [
    String(item.index),
    item.question,
    item.predictedSql,
    item.goldenSql,
    item.passed ? "PASS" : "FAIL",
    item.score.toFixed(2),
    item.latencyMs === null ? "" : String(Math.round(item.latencyMs)),
    item.difficulty,
    item.domain,
  ]);
  const csv = [headers, ...rows].map((row) => row.map(escapeCsvField).join(",")).join("\r\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
