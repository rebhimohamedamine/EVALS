import { Fragment, useEffect, useMemo, useState } from "react";
import {
  compareConversationVersions,
  listConversationDatasets,
  listConversationRunsForDataset,
  type ConversationCaseDiff,
  type ConversationDataset,
  type ConversationEvalRun,
  type ConversationVersionComparisonResult,
} from "../api";

type Props = {
  initialDataset?: string;
  initialVersionA?: string;
  initialVersionB?: string;
  embedded?: boolean;
};

function pct(score: number): string {
  return `${Math.round(score * 100)}%`;
}

function deltaColor(delta: number): string {
  if (delta > 0.05) return "var(--green)";
  if (delta < -0.05) return "var(--red)";
  return "var(--text-muted)";
}

type Status = ConversationCaseDiff["status"];
function StatusBadge({ status }: { status: Status }) {
  const config: Record<Status, { label: string; color: string; bg: string }> = {
    improved: { label: "↑ Improved", color: "#16a34a", bg: "rgba(22,163,74,.15)" },
    regressed: { label: "↓ Regressed", color: "#ef4444", bg: "rgba(239,68,68,.15)" },
    unchanged: { label: "— Unchanged", color: "var(--text-muted)", bg: "rgba(148,163,184,.15)" },
  };
  const c = config[status];
  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 700,
        borderRadius: 999,
        padding: "2px 8px",
        color: c.color,
        background: c.bg,
      }}
    >
      {c.label}
    </span>
  );
}

function TurnCompareRows({
  turnsA,
  turnsB,
}: {
  turnsA: ConversationCaseDiff["turnsA"];
  turnsB: ConversationCaseDiff["turnsB"];
}) {
  const len = Math.max(turnsA.length, turnsB.length);
  if (len === 0) {
    return <div style={{ fontSize: 12, color: "var(--text-muted)" }}>No turns in either run.</div>;
  }
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="eval-results-table" style={{ width: "100%", fontSize: 12 }}>
        <thead>
          <tr>
            <th>Turn</th>
            <th>User Message</th>
            <th>Version A Response</th>
            <th>Version B Response</th>
            <th>Δ Turn Score</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: len }, (_, i) => {
            const a = turnsA[i];
            const b = turnsB[i];
            const delta = (b?.turnScore ?? 0) - (a?.turnScore ?? 0);
            return (
              <tr key={i}>
                <td className="eval-row-num">{i + 1}</td>
                <td
                  className="eval-output-cell"
                  style={{
                    maxWidth: 280,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={a?.userMessage ?? b?.userMessage ?? ""}
                >
                  {a?.userMessage ?? b?.userMessage ?? "—"}
                </td>
                <td
                  className="eval-output-cell"
                  style={{
                    maxWidth: 320,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={a?.agentResponse ?? ""}
                >
                  {a?.agentResponse ?? "—"}
                </td>
                <td
                  className="eval-output-cell"
                  style={{
                    maxWidth: 320,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={b?.agentResponse ?? ""}
                >
                  {b?.agentResponse ?? "—"}
                </td>
                <td style={{ color: deltaColor(delta), fontWeight: 700, textAlign: "center" }}>
                  {delta >= 0 ? "+" : ""}
                  {pct(delta)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ConversationMetricDelta({
  caseDiff,
}: {
  caseDiff: ConversationCaseDiff;
}) {
  const names = Array.from(
    new Set([
      ...caseDiff.conversationMetricsA.map((m) => m.metric),
      ...caseDiff.conversationMetricsB.map((m) => m.metric),
    ]),
  );
  if (names.length === 0) {
    return <div style={{ fontSize: 12, color: "var(--text-muted)" }}>No conversation metrics.</div>;
  }
  return (
    <div style={{ display: "grid", gap: 6 }}>
      {names.map((name) => {
        const a = caseDiff.conversationMetricsA.find((m) => m.metric === name)?.score ?? 0;
        const b = caseDiff.conversationMetricsB.find((m) => m.metric === name)?.score ?? 0;
        const delta = b - a;
        return (
          <div
            key={name}
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(120px, 1fr) 80px 80px 80px",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: "6px 8px",
              background: "var(--bg-elevated)",
            }}
          >
            <span style={{ fontWeight: 600 }}>{name}</span>
            <span style={{ fontFamily: "var(--mono)", color: "var(--text-secondary)" }}>
              A {pct(a)}
            </span>
            <span style={{ fontFamily: "var(--mono)", color: "var(--text-secondary)" }}>
              B {pct(b)}
            </span>
            <span style={{ color: deltaColor(delta), fontWeight: 700 }}>
              {delta >= 0 ? "+" : ""}
              {pct(delta)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default function ConversationComparePage({
  initialDataset = "",
  initialVersionA = "",
  initialVersionB = "",
  embedded = false,
}: Props) {
  const [dataset, setDataset] = useState(initialDataset);
  const [versionA, setVersionA] = useState(initialVersionA);
  const [versionB, setVersionB] = useState(initialVersionB);
  const [result, setResult] = useState<ConversationVersionComparisonResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);

  const [datasets, setDatasets] = useState<ConversationDataset[]>([]);
  const [runs, setRuns] = useState<ConversationEvalRun[]>([]);
  const [loadingMetadata, setLoadingMetadata] = useState(false);

  useEffect(() => {
    if (initialDataset) setDataset(initialDataset);
    if (initialVersionA) setVersionA(initialVersionA);
    if (initialVersionB) setVersionB(initialVersionB);
  }, [initialDataset, initialVersionA, initialVersionB]);

  useEffect(() => {
    let mounted = true;
    setLoadingMetadata(true);
    listConversationDatasets()
      .then(({ datasets: ds }) => {
        if (!mounted) return;
        setDatasets(ds);
      })
      .catch(() => {
        if (!mounted) return;
        setDatasets([]);
      })
      .finally(() => {
        if (!mounted) return;
        setLoadingMetadata(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!dataset) {
      setRuns([]);
      return;
    }
    const ds = datasets.find((d) => d.name === dataset);
    if (!ds) return;
    listConversationRunsForDataset(ds.id)
      .then(({ runs: rs }) => setRuns(rs))
      .catch(() => setRuns([]));
  }, [dataset, datasets]);

  const versions = useMemo(
    () => Array.from(new Set(runs.map((r) => r.agentVersion))).sort(),
    [runs],
  );

  async function runCompare(
    ds = dataset,
    vA = versionA,
    vB = versionB,
  ): Promise<void> {
    if (!ds || !vA || !vB) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setExpandedCaseId(null);
    try {
      const data = await compareConversationVersions(ds, vA, vB);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Compare failed");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialDataset && initialVersionA && initialVersionB) {
      void runCompare(initialDataset, initialVersionA, initialVersionB);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDataset, initialVersionA, initialVersionB]);

  return (
    <div className={`page-shell${embedded ? ' embedded' : ''}`} style={{ maxWidth: 1300 }}>
      {!embedded ? (
        <div className="page-header">
          <div className="page-title">Conversation Comparison</div>
          <div className="page-subtitle">
            Compare full-conversation behavior between two agent versions
          </div>
        </div>
      ) : null}

      <div
        className="filter-bar"
        style={{
          marginTop: 10,
          marginBottom: 16,
          borderRadius: 12,
          alignItems: "flex-end",
        }}
      >
        <div className="filter-group">
          <div className="filter-field">
            <label>Dataset</label>
            <select
              value={dataset}
              onChange={(e) => {
                setDataset(e.target.value);
                setVersionA("");
                setVersionB("");
                setResult(null);
              }}
              disabled={loadingMetadata}
              style={{ minWidth: 240 }}
            >
              <option value="">Select dataset…</option>
              {datasets.map((ds) => (
                <option key={ds.id} value={ds.name}>
                  {ds.name}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <label>Version A</label>
            <select
              value={versionA}
              onChange={(e) => setVersionA(e.target.value)}
              disabled={!dataset}
              style={{ minWidth: 170 }}
            >
              <option value="">Select version…</option>
              {versionA && !versions.includes(versionA) ? (
                <option value={versionA}>{versionA}</option>
              ) : null}
              {versions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <label>Version B</label>
            <select
              value={versionB}
              onChange={(e) => setVersionB(e.target.value)}
              disabled={!dataset}
              style={{ minWidth: 170 }}
            >
              <option value="">Select version…</option>
              {versionB && !versions.includes(versionB) ? (
                <option value={versionB}>{versionB}</option>
              ) : null}
              {versions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-actions">
            <button
              className="btn"
              onClick={() => {
                void runCompare();
              }}
              disabled={loading || !dataset || !versionA || !versionB}
            >
              {loading ? "Comparing…" : "Compare"}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="empty-state" style={{ color: "var(--red)" }}>
          {error}
        </div>
      )}

      {result && (
        <>
          <div className="stats-grid" style={{ marginBottom: 14 }}>
            <div className="stat-card">
              <div className="stat-value" style={{ color: "var(--green)" }}>
                {result.summary.improved}
              </div>
              <div className="stat-label">Improved</div>
            </div>
            <div className="stat-card">
              <div className="stat-value" style={{ color: "var(--red)" }}>
                {result.summary.regressed}
              </div>
              <div className="stat-label">Regressed</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{result.summary.unchanged}</div>
              <div className="stat-label">Unchanged</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{pct(result.summary.avgScoreA)}</div>
              <div className="stat-label">{result.versionA.agentVersion}</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{pct(result.summary.avgScoreB)}</div>
              <div className="stat-label">{result.versionB.agentVersion}</div>
            </div>
            <div className="stat-card">
              <div
                className="stat-value"
                style={{ color: deltaColor(result.summary.avgDelta) }}
              >
                {result.summary.avgDelta >= 0 ? "+" : ""}
                {pct(result.summary.avgDelta)}
              </div>
              <div className="stat-label">Avg Δ Score</div>
            </div>
          </div>

          <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10 }}>
            <strong>Dataset:</strong> {result.dataset.name} ·{" "}
            <strong>A run:</strong> {result.versionA.runId} · <strong>B run:</strong>{" "}
            {result.versionB.runId}
          </div>

          <div style={{ overflowX: "auto", border: "1px solid var(--border)", borderRadius: 8 }}>
            <table className="eval-results-table" style={{ width: "100%", fontSize: 12 }}>
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Turns A</th>
                  <th>Turns B</th>
                  <th>Score A</th>
                  <th>Score B</th>
                  <th>Δ</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {result.cases.map((c) => {
                  const expanded = expandedCaseId === c.exampleId;
                  return (
                    <Fragment key={c.exampleId}>
                      <tr
                        style={{
                          cursor: "pointer",
                          background: expanded ? "var(--bg-hover)" : undefined,
                        }}
                        onClick={() => setExpandedCaseId(expanded ? null : c.exampleId)}
                      >
                        <td style={{ fontFamily: "var(--mono)", fontSize: 11 }}>
                          {c.caseId ?? `${c.exampleId.slice(0, 14)}…`}
                        </td>
                        <td style={{ textAlign: "center" }}>{c.turnsA.length}</td>
                        <td style={{ textAlign: "center" }}>{c.turnsB.length}</td>
                        <td style={{ textAlign: "center" }}>{pct(c.scoreA)}</td>
                        <td style={{ textAlign: "center" }}>{pct(c.scoreB)}</td>
                        <td style={{ textAlign: "center", color: deltaColor(c.delta), fontWeight: 700 }}>
                          {c.delta >= 0 ? "+" : ""}
                          {pct(c.delta)}
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <StatusBadge status={c.status} />
                        </td>
                      </tr>
                      {expanded ? (
                        <tr>
                          <td colSpan={7} style={{ padding: 12, background: "var(--bg-card)" }}>
                            <div style={{ display: "grid", gap: 12 }}>
                              <div>
                                <div
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    textTransform: "uppercase",
                                    letterSpacing: ".5px",
                                    color: "var(--text-muted)",
                                    marginBottom: 6,
                                  }}
                                >
                                  Turn Diff
                                </div>
                                <TurnCompareRows turnsA={c.turnsA} turnsB={c.turnsB} />
                              </div>
                              <div>
                                <div
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    textTransform: "uppercase",
                                    letterSpacing: ".5px",
                                    color: "var(--text-muted)",
                                    marginBottom: 6,
                                  }}
                                >
                                  Conversation Metrics
                                </div>
                                <ConversationMetricDelta caseDiff={c} />
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!result && !loading && !error && (
        <div className="empty-state">
          Select a dataset and two versions to compare full conversation transcripts.
        </div>
      )}
    </div>
  );
}
