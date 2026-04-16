import { useEffect, useMemo, useState } from "react";
import {
  getConversationRun,
  getConversationRunResults,
  type ConversationEvalResult,
  type ConversationEvalRun,
} from "../api";

type Props = {
  runId: string;
  onBack: () => void;
};

function pct(score: number): string {
  return `${Math.round(score * 100)}%`;
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return date.toLocaleString();
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, n) => sum + n, 0) / values.length;
}

function buildConversationMetricBreakdown(results: ConversationEvalResult[]) {
  const map = new Map<
    string,
    { metric: string; total: number; passed: number; scoreSum: number }
  >();
  for (const result of results) {
    for (const metric of result.conversationMetrics) {
      const row = map.get(metric.metric) ?? {
        metric: metric.metric,
        total: 0,
        passed: 0,
        scoreSum: 0,
      };
      row.total += 1;
      row.scoreSum += metric.score;
      if (metric.passed) row.passed += 1;
      map.set(metric.metric, row);
    }
  }
  return [...map.values()]
    .map((row) => ({
      ...row,
      failed: row.total - row.passed,
      passRate: row.total > 0 ? row.passed / row.total : 0,
      avgScore: row.total > 0 ? row.scoreSum / row.total : 0,
    }))
    .sort((a, b) => a.passRate - b.passRate || a.avgScore - b.avgScore);
}

function buildTurnMetricBreakdown(results: ConversationEvalResult[]) {
  const map = new Map<
    string,
    {
      metric: string;
      category: string;
      total: number;
      passed: number;
      scoreSum: number;
    }
  >();
  for (const result of results) {
    for (const turn of result.turns) {
      for (const metric of turn.turnMetrics) {
        const key = `${metric.category}:${metric.metric}`;
        const row = map.get(key) ?? {
          metric: metric.metric,
          category: metric.category,
          total: 0,
          passed: 0,
          scoreSum: 0,
        };
        row.total += 1;
        row.scoreSum += metric.score;
        if (metric.passed) row.passed += 1;
        map.set(key, row);
      }
    }
  }
  return [...map.values()]
    .map((row) => ({
      ...row,
      failed: row.total - row.passed,
      passRate: row.total > 0 ? row.passed / row.total : 0,
      avgScore: row.total > 0 ? row.scoreSum / row.total : 0,
    }))
    .sort((a, b) => a.passRate - b.passRate || a.avgScore - b.avgScore);
}

function buildTurnFailureHotspots(results: ConversationEvalResult[]) {
  const hotspots = results.flatMap((result, caseIndex) =>
    result.turns.flatMap((turn) =>
      turn.turnMetrics
        .filter((metric) => !metric.passed)
        .map((metric) => ({
          caseIndex: caseIndex + 1,
          turnIndex: turn.turnIndex + 1,
          metric: metric.metric,
          category: metric.category,
          score: metric.score,
          detail: metric.detail ?? "",
        })),
    ),
  );
  return hotspots.sort((a, b) => a.score - b.score).slice(0, 10);
}

export default function ConversationResultDetail({ runId, onBack }: Props) {
  const [run, setRun] = useState<ConversationEvalRun | null>(null);
  const [results, setResults] = useState<ConversationEvalResult[]>([]);
  const [selectedExampleId, setSelectedExampleId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);

    Promise.all([getConversationRun(runId), getConversationRunResults(runId)])
      .then(([runResp, resultsResp]) => {
        if (!mounted) return;
        setRun(runResp);
        setResults(resultsResp.results);
        if (resultsResp.results.length > 0) {
          setSelectedExampleId(resultsResp.results[0]!.exampleId);
        }
      })
      .catch((err: Error) => {
        if (!mounted) return;
        setError(err.message || "Failed to load conversation run");
      })
      .finally(() => {
        if (!mounted) return;
        setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [runId]);

  const selectedResult = useMemo(
    () => results.find((r) => r.exampleId === selectedExampleId) ?? results[0] ?? null,
    [results, selectedExampleId],
  );

  const summary = useMemo(() => {
    if (results.length === 0) return null;
    const passed = results.filter((r) => r.passed).length;
    const avgScore =
      results.reduce((sum, r) => sum + r.overallScore, 0) / results.length;
    const avgTurns =
      results.reduce((sum, r) => sum + r.turns.length, 0) / results.length;
    return {
      total: results.length,
      passed,
      failed: results.length - passed,
      avgScore,
      avgTurns,
    };
  }, [results]);

  const conversationMetricHealth = useMemo(
    () => buildConversationMetricBreakdown(results),
    [results],
  );

  const turnMetricHealth = useMemo(
    () => buildTurnMetricBreakdown(results),
    [results],
  );

  const turnFailureHotspots = useMemo(
    () => buildTurnFailureHotspots(results),
    [results],
  );

  return (
    <div style={{ padding: "24px 28px" }}>
      <div className="page-header" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button className="btn btn-ghost" onClick={onBack}>
            ← Back
          </button>
          <div>
            <div className="page-title">Conversation Run Detail</div>
            <div className="page-subtitle">
              Turn-by-turn transcript and conversation-level metrics
            </div>
          </div>
        </div>
      </div>

      {loading && <div className="empty-state">Loading…</div>}
      {error && (
        <div className="empty-state" style={{ color: "var(--red)" }}>
          {error}
        </div>
      )}

      {!loading && !error && run && (
        <>
          <div className="stats-grid" style={{ marginBottom: 16 }}>
            <div className="stat-card">
              <div className="stat-value">{run.agentVersion}</div>
              <div className="stat-label">Agent Version</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{run.status}</div>
              <div className="stat-label">Run Status</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{summary ? summary.total : 0}</div>
              <div className="stat-label">Conversations</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">
                {summary ? pct(summary.avgScore) : "—"}
              </div>
              <div className="stat-label">Avg Overall Score</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">
                {summary ? summary.avgTurns.toFixed(1) : "—"}
              </div>
              <div className="stat-label">Avg Turns</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{fmtDateTime(run.completedAt)}</div>
              <div className="stat-label">Completed At</div>
            </div>
          </div>

          {results.length === 0 ? (
            <div className="empty-state">No results found for this run.</div>
          ) : (
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 14,
                  flexWrap: "wrap",
                }}
              >
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: ".5px",
                    color: "var(--text-muted)",
                  }}
                >
                  Conversation Case
                </label>
                <select
                  value={selectedResult?.exampleId ?? ""}
                  onChange={(e) => setSelectedExampleId(e.target.value)}
                  style={{ minWidth: 280 }}
                >
                  {results.map((r, idx) => (
                    <option key={r.exampleId} value={r.exampleId}>
                      {`#${idx + 1} · ${r.exampleId.slice(0, 18)}${
                        r.exampleId.length > 18 ? "…" : ""
                      }`}
                    </option>
                  ))}
                </select>
                {selectedResult && (
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    Overall:{" "}
                    <strong
                      style={{
                        color: selectedResult.passed ? "var(--green)" : "var(--red)",
                      }}
                    >
                      {pct(selectedResult.overallScore)}
                    </strong>
                  </span>
                )}
              </div>

              <div style={{ marginBottom: 14, display: "grid", gap: 10 }}>
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: ".5px",
                    color: "var(--text-muted)",
                  }}
                >
                  Run Diagnostics
                </div>

                <div style={{ overflowX: "auto" }}>
                  <table className="eval-results-table" style={{ width: "100%", fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th>Conversation Metric</th>
                        <th>Pass Rate</th>
                        <th>Avg Score</th>
                        <th>Failed Cases</th>
                      </tr>
                    </thead>
                    <tbody>
                      {conversationMetricHealth.length === 0 ? (
                        <tr>
                          <td colSpan={4} style={{ color: "var(--text-muted)" }}>
                            No conversation-level metrics available.
                          </td>
                        </tr>
                      ) : (
                        conversationMetricHealth.map((m) => (
                          <tr key={`conv-health-${m.metric}`}>
                            <td>{m.metric}</td>
                            <td style={{ color: m.passRate >= 0.8 ? "var(--green)" : "var(--red)", fontWeight: 700 }}>
                              {pct(m.passRate)}
                            </td>
                            <td style={{ fontFamily: "var(--mono)" }}>{m.avgScore.toFixed(2)}</td>
                            <td>{m.failed}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div style={{ overflowX: "auto" }}>
                  <table className="eval-results-table" style={{ width: "100%", fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th>Turn Metric</th>
                        <th>Category</th>
                        <th>Pass Rate</th>
                        <th>Avg Score</th>
                        <th>Failed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {turnMetricHealth.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ color: "var(--text-muted)" }}>
                            No turn-level metrics available.
                          </td>
                        </tr>
                      ) : (
                        turnMetricHealth.map((m) => (
                          <tr key={`turn-health-${m.category}-${m.metric}`}>
                            <td>{m.metric}</td>
                            <td style={{ textTransform: "uppercase", fontSize: 10, color: "var(--text-muted)" }}>
                              {m.category}
                            </td>
                            <td style={{ color: m.passRate >= 0.8 ? "var(--green)" : "var(--red)", fontWeight: 700 }}>
                              {pct(m.passRate)}
                            </td>
                            <td style={{ fontFamily: "var(--mono)" }}>{m.avgScore.toFixed(2)}</td>
                            <td>{m.failed}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div style={{ overflowX: "auto" }}>
                  <table className="eval-results-table" style={{ width: "100%", fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th>Case</th>
                        <th>Turn</th>
                        <th>Metric</th>
                        <th>Score</th>
                        <th>Detail</th>
                      </tr>
                    </thead>
                    <tbody>
                      {turnFailureHotspots.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ color: "var(--green)" }}>
                            No failing turn metrics in this run.
                          </td>
                        </tr>
                      ) : (
                        turnFailureHotspots.map((h, idx) => (
                          <tr key={`turn-hotspot-${idx}-${h.metric}`}>
                            <td>{`#${h.caseIndex}`}</td>
                            <td>{`T${h.turnIndex}`}</td>
                            <td>{h.metric}</td>
                            <td style={{ color: "var(--red)", fontWeight: 700 }}>
                              {h.score.toFixed(2)}
                            </td>
                            <td className="eval-output-cell" style={{ maxWidth: 340 }}>
                              {h.detail || "No detail"}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {selectedResult && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1.8fr) minmax(250px, 1fr)",
                    gap: 16,
                  }}
                >
                  <div
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      padding: 14,
                      background: "var(--bg-card)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        textTransform: "uppercase",
                        letterSpacing: ".5px",
                        color: "var(--text-muted)",
                        marginBottom: 10,
                      }}
                    >
                      Transcript
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      {selectedResult.turns.map((turn) => (
                        <div
                          key={`${selectedResult.exampleId}-${turn.turnIndex}`}
                          style={{
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            padding: 10,
                            background: "var(--bg-elevated)",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              marginBottom: 8,
                            }}
                          >
                            <div
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                color: "var(--text-secondary)",
                              }}
                            >
                              Turn {turn.turnIndex + 1}
                            </div>
                            <div
                              style={{
                                fontSize: 11,
                                fontFamily: "var(--mono)",
                                color: turn.turnScore >= 0.7 ? "var(--green)" : "var(--amber)",
                              }}
                            >
                              Score {pct(turn.turnScore)}
                            </div>
                          </div>

                          <div style={{ display: "grid", gap: 8 }}>
                            <div
                              style={{
                                border: "1px solid var(--border)",
                                background: "var(--bg)",
                                borderRadius: 6,
                                padding: 8,
                              }}
                            >
                              <div
                                style={{
                                  fontSize: 10,
                                  textTransform: "uppercase",
                                  fontWeight: 700,
                                  color: "var(--text-muted)",
                                  marginBottom: 4,
                                }}
                              >
                                User
                              </div>
                              <div style={{ fontSize: 12, whiteSpace: "pre-wrap" }}>
                                {turn.userMessage}
                              </div>
                            </div>

                            <div
                              style={{
                                border: "1px solid var(--border)",
                                background: "var(--bg)",
                                borderRadius: 6,
                                padding: 8,
                              }}
                            >
                              <div
                                style={{
                                  fontSize: 10,
                                  textTransform: "uppercase",
                                  fontWeight: 700,
                                  color: "var(--text-muted)",
                                  marginBottom: 4,
                                }}
                              >
                                Assistant
                              </div>
                              <div
                                style={{
                                  fontSize: 12,
                                  whiteSpace: "pre-wrap",
                                  fontFamily: "var(--mono)",
                                  color: "var(--text-secondary)",
                                }}
                              >
                                {turn.agentResponse}
                              </div>
                            </div>

                            {turn.goldenResponse ? (
                              <div
                                style={{
                                  border: "1px solid #9ca3af44",
                                  background: "#9ca3af10",
                                  borderRadius: 6,
                                  padding: 8,
                                }}
                              >
                                <div
                                  style={{
                                    fontSize: 10,
                                    textTransform: "uppercase",
                                    fontWeight: 700,
                                    color: "var(--text-muted)",
                                    marginBottom: 4,
                                  }}
                                >
                                  Golden
                                </div>
                                <div
                                  style={{
                                    fontSize: 12,
                                    whiteSpace: "pre-wrap",
                                    fontFamily: "var(--mono)",
                                    color: "var(--text-secondary)",
                                  }}
                                >
                                  {turn.goldenResponse}
                                </div>
                              </div>
                            ) : null}
                          </div>

                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: 6,
                              marginTop: 8,
                            }}
                          >
                            {turn.turnMetrics.length === 0 ? (
                              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                                No turn metrics
                              </span>
                            ) : (
                              turn.turnMetrics.map((m) => (
                                <span
                                  key={`${turn.turnIndex}-${m.metric}-${m.category}`}
                                  style={{
                                    fontSize: 10,
                                    borderRadius: 999,
                                    padding: "2px 8px",
                                    border: `1px solid ${
                                      m.passed ? "rgba(34,197,94,.45)" : "rgba(249,115,115,.45)"
                                    }`,
                                    color: m.passed ? "var(--green)" : "var(--red)",
                                    background: m.passed
                                      ? "rgba(34,197,94,.12)"
                                      : "rgba(249,115,115,.12)",
                                  }}
                                  title={m.detail ?? ""}
                                >
                                  {m.metric}: {pct(m.score)}
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      padding: 14,
                      background: "var(--bg-card)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        textTransform: "uppercase",
                        letterSpacing: ".5px",
                        color: "var(--text-muted)",
                        marginBottom: 10,
                      }}
                    >
                      Conversation Scorecard
                    </div>

                    <div
                      style={{
                        fontSize: 24,
                        fontWeight: 700,
                        color: selectedResult.passed ? "var(--green)" : "var(--red)",
                        marginBottom: 4,
                      }}
                    >
                      {pct(selectedResult.overallScore)}
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        textTransform: "uppercase",
                        letterSpacing: ".5px",
                        color: "var(--text-muted)",
                        marginBottom: 12,
                      }}
                    >
                      {selectedResult.passed ? "Passed" : "Failed"}
                    </div>

                    {selectedResult.error ? (
                      <div
                        style={{
                          border: "1px solid rgba(249,115,115,.4)",
                          borderRadius: 6,
                          background: "rgba(249,115,115,.12)",
                          color: "var(--red)",
                          fontSize: 11,
                          padding: "8px 10px",
                          marginBottom: 10,
                        }}
                      >
                        {selectedResult.error}
                      </div>
                    ) : null}

                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {selectedResult.conversationMetrics.length === 0 ? (
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          No conversation-level metrics for this run.
                        </div>
                      ) : (
                        selectedResult.conversationMetrics.map((m) => (
                          <div
                            key={`${selectedResult.exampleId}-${m.metric}`}
                            style={{
                              border: "1px solid var(--border)",
                              borderRadius: 6,
                              padding: "8px 10px",
                              background: "var(--bg-elevated)",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                              }}
                            >
                              <span style={{ fontSize: 11, fontWeight: 600 }}>{m.metric}</span>
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color: m.passed ? "var(--green)" : "var(--red)",
                                }}
                              >
                                {pct(m.score)}
                              </span>
                            </div>
                            {m.detail ? (
                              <div
                                style={{
                                  marginTop: 4,
                                  fontSize: 11,
                                  color: "var(--text-muted)",
                                  whiteSpace: "pre-wrap",
                                }}
                              >
                                {m.detail}
                              </div>
                            ) : null}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
