import type {
  ConversationRunDetail,
  EvaluationRunDetail,
} from "@/types/evaluation-run-series";

function escapeCsvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function downloadCsv(headers: string[], rows: string[][], filename: string) {
  const csv = [headers, ...rows]
    .map((row) => row.map(escapeCsvField).join(","))
    .join("\r\n");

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

/** Exports whatever cases the caller passes in — the caller is expected to
 *  pass the currently-filtered list, so Export reflects what's on screen. */
export function exportEvaluationCasesToCsv(
  cases: EvaluationRunDetail["cases"],
  filename: string,
) {
  const headers = [
    "#",
    "Input",
    "Ground Truth",
    "Agent Output",
    "Result",
    "Score",
    "Latency (ms)",
  ];
  const rows = cases.map((item) => [
    String(item.index),
    item.input,
    item.groundTruth,
    item.agentOutput,
    item.passed ? "PASS" : "FAIL",
    item.score.toFixed(2),
    item.latencyMs === null ? "" : String(Math.round(item.latencyMs)),
  ]);
  downloadCsv(headers, rows, filename);
}

/** One row per turn, so a multi-turn case's whole transcript is visible in
 *  the exported sheet rather than collapsed into a single cell. */
export function exportConversationCasesToCsv(
  cases: ConversationRunDetail["cases"],
  filename: string,
) {
  const headers = [
    "#",
    "Turn",
    "User Message",
    "Agent Response",
    "Golden Response",
    "Turn Score",
    "Case Score",
    "Result",
  ];
  const rows = cases.flatMap((item) =>
    item.turns.map((turn) => [
      String(item.index),
      String(turn.turnIndex + 1),
      turn.userMessage,
      turn.agentResponse,
      turn.goldenResponse,
      turn.turnScore.toFixed(2),
      item.overallScore.toFixed(2),
      item.passed ? "PASS" : "FAIL",
    ]),
  );
  downloadCsv(headers, rows, filename);
}
