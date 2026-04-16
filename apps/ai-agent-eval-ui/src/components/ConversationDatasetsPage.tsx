import { useEffect, useState } from 'react';
import {
  getConversationDatasetWithExamples,
  listConversationDatasets,
  listConversationRunsForDataset,
  listConversationRunSummariesForDataset,
  type ConversationDataset,
  type ConversationEvalRun,
  type ConversationExample,
  type ConversationEvalRunSummary,
} from '../api';

type DatasetRowState = {
  dataset: ConversationDataset;
  expanded: boolean;
  examples: ConversationExample[] | null;
  runs: ConversationEvalRun[] | null;
  loading: boolean;
  summaries: ConversationEvalRunSummary[] | null;
  summariesError: string | null;
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function ConversationDatasetsPage({
  onOpenRun,
  onCompare,
  embedded = false,
  projectId,
}: {
  onOpenRun: (runId: string) => void;
  onCompare: (datasetName: string, versionA: string, versionB: string) => void;
  embedded?: boolean;
  projectId?: string;
}) {
  const [rows, setRows] = useState<DatasetRowState[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    listConversationDatasets(projectId)
      .then(({ datasets }) => {
        setRows(
          datasets.map((d) => ({
            dataset: d,
            expanded: false,
            examples: null,
            runs: null,
            loading: false,
            summaries: null,
            summariesError: null,
          })),
        );
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [projectId]);

  function toggle(idx: number) {
    const row = rows[idx]!;
    const alreadyLoaded = row.examples !== null && row.summaries !== null;
    setRows((prev) =>
      prev.map((r, i) =>
        i === idx ? { ...r, expanded: !r.expanded, loading: !alreadyLoaded } : r,
      ),
    );

    if (!alreadyLoaded) {
      const id = row.dataset.id;
      Promise.all([
        getConversationDatasetWithExamples(id).catch(() => ({
          dataset: row.dataset,
          examples: [] as ConversationExample[],
        })),
        listConversationRunsForDataset(id).catch(() => ({
          runs: [] as ConversationEvalRun[],
        })),
        listConversationRunSummariesForDataset(id, 6).catch((err: Error) => ({
          __error: err.message,
        } as const)),
      ]).then(([datasetResp, runsResp, summariesResp]) => {
        setRows((prev) =>
          prev.map((r, i) =>
            i === idx
              ? {
                  ...r,
                  examples: datasetResp.examples,
                  runs: runsResp.runs,
                  summaries:
                    summariesResp && '__error' in summariesResp
                      ? []
                      : summariesResp?.summaries ?? [],
                  summariesError:
                    summariesResp && '__error' in summariesResp
                      ? summariesResp.__error
                      : null,
                  loading: false,
                }
              : r,
          ),
        );
      });
    }
  }

  return (
    <div className={`page-shell${embedded ? ' embedded' : ''}`}>
      {!embedded ? (
        <div className="page-header">
          <div className="page-title">Conversation Datasets</div>
          <div className="page-subtitle">Multi-turn evaluation datasets and runs</div>
        </div>
      ) : null}

      {loading && <div className="empty-state">Loading…</div>}
      {error && (
        <div className="empty-state" style={{ color: 'var(--red)' }}>
          {error}
        </div>
      )}

      {!loading && !error && rows.length === 0 && (
        <div className="empty-state">
          No conversation datasets yet. Use `evalConversation()` from the SDK to create and run one.
        </div>
      )}

      {!loading &&
        rows.map((row, idx) => (
          <div
            key={row.dataset.id}
            style={{
              border: '1px solid var(--border)',
              borderRadius: 8,
              marginBottom: 12,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 16px',
                cursor: 'pointer',
                background: row.expanded ? 'var(--surface-elevated)' : 'var(--surface)',
                userSelect: 'none',
              }}
              onClick={() => toggle(idx)}
            >
              <span style={{ fontWeight: 700, fontSize: 13, flex: 1, minWidth: 0 }}>
                {row.dataset.name}
              </span>
              {row.dataset.description && (
                <span
                  style={{
                    fontSize: 12,
                    color: 'var(--text-muted)',
                    flex: 2,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {row.dataset.description}
                </span>
              )}
              <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                {fmtDate(row.dataset.createdAt)}
              </span>
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                {row.expanded ? '▲' : '▼'}
              </span>
            </div>

            {row.expanded && (
              <div style={{ borderTop: '1px solid var(--border)', padding: '16px' }}>
                {row.loading && (
                  <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>Loading…</div>
                )}

                {!row.loading && row.examples && (
                  <div style={{ marginBottom: 20 }}>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        textTransform: 'uppercase',
                        letterSpacing: '.5px',
                        marginBottom: 8,
                      }}
                    >
                      Examples ({row.examples.length})
                    </div>
                    {row.examples.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        No examples yet.
                      </div>
                    ) : (
                      <div style={{ overflowX: 'auto' }}>
                        <table className="eval-results-table" style={{ width: '100%', fontSize: 12 }}>
                          <thead>
                            <tr>
                              <th>#</th>
                              <th>Turns</th>
                              <th>First User Message</th>
                            </tr>
                          </thead>
                          <tbody>
                            {row.examples.map((ex, i) => (
                              <tr key={ex.id}>
                                <td className="eval-row-num">{i + 1}</td>
                                <td>{ex.turns.length}</td>
                                <td
                                  className="eval-output-cell"
                                  style={{
                                    maxWidth: 500,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {ex.turns[0]?.userMessage ?? ''}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {!row.loading && row.runs && (
                  <div>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        textTransform: 'uppercase',
                        letterSpacing: '.5px',
                        marginBottom: 8,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <span>Conversation Runs ({row.runs.length})</span>
                      {row.runs.filter((r) => r.status === 'completed').length >= 2 && (() => {
                        const completed = row.runs.filter((r) => r.status === 'completed');
                        const latest = completed[0]!;
                        const prev = completed[1]!;
                        return (
                          <button
                            className="btn btn-ghost"
                            style={{ fontSize: 11, padding: '3px 8px', whiteSpace: 'nowrap' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onCompare(row.dataset.name, prev.agentVersion, latest.agentVersion);
                            }}
                          >
                            ⇄ Compare
                          </button>
                        );
                      })()}
                    </div>
                    {row.runs.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        No runs yet.
                      </div>
                    ) : (
                      <div style={{ overflowX: 'auto' }}>
                        <table className="eval-results-table" style={{ width: '100%', fontSize: 12 }}>
                          <thead>
                            <tr>
                              <th>#</th>
                              <th>Agent version</th>
                              <th>Status</th>
                              <th>Conversation metrics</th>
                              <th>Created</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {[...row.runs].reverse().map((run, i) => (
                              <tr key={run.id}>
                                <td className="eval-row-num">{row.runs!.length - i}</td>
                                <td style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>
                                  {run.agentVersion}
                                </td>
                                <td>{run.status}</td>
                                <td style={{ fontSize: 11 }}>
                                  {(run.conversationMetrics ?? []).join(', ') || '—'}
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(run.createdAt)}</td>
                                <td style={{ textAlign: 'right' }}>
                                  <button
                                    className="btn btn-ghost"
                                    style={{ fontSize: 11, padding: '4px 8px' }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenRun(run.id);
                                    }}
                                  >
                                    Open
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div style={{ marginTop: 12 }}>
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: 'var(--text-muted)',
                          textTransform: 'uppercase',
                          letterSpacing: '.5px',
                          marginBottom: 8,
                        }}
                      >
                        Recent Run Trends
                      </div>
                      {row.summariesError ? (
                        <div style={{ fontSize: 12, color: 'var(--red)' }}>
                          {row.summariesError}
                        </div>
                      ) : !row.summaries || row.summaries.length === 0 ? (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          No completed conversation run trends yet.
                        </div>
                      ) : (
                        <>
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                              gap: 8,
                              marginBottom: 10,
                            }}
                          >
                            {row.summaries
                              .filter((s) => s.status === 'completed')
                              .map((summary) => (
                                <div key={summary.runId} className="stat-card" style={{ padding: 10 }}>
                                  <div
                                    style={{
                                      fontSize: 11,
                                      fontFamily: 'var(--mono)',
                                      color: 'var(--text-secondary)',
                                      marginBottom: 6,
                                    }}
                                  >
                                    {summary.agentVersion}
                                  </div>
                                  <div
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      fontSize: 11,
                                      marginBottom: 4,
                                    }}
                                  >
                                    <span style={{ color: 'var(--text-muted)' }}>Pass rate</span>
                                    <strong>{`${Math.round(summary.passRate * 100)}%`}</strong>
                                  </div>
                                  <div
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      fontSize: 11,
                                      marginBottom: 4,
                                    }}
                                  >
                                    <span style={{ color: 'var(--text-muted)' }}>Avg score</span>
                                    <strong>{`${Math.round(summary.avgScore * 100)}%`}</strong>
                                  </div>
                                  <div
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      fontSize: 11,
                                      marginBottom: 4,
                                    }}
                                  >
                                    <span style={{ color: 'var(--text-muted)' }}>Avg turns</span>
                                    <strong>{summary.avgTurns.toFixed(1)}</strong>
                                  </div>
                                  <div
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      fontSize: 11,
                                      marginBottom: 6,
                                    }}
                                  >
                                    <span style={{ color: 'var(--text-muted)' }}>Conversations</span>
                                    <strong>{summary.totalConversations}</strong>
                                  </div>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                    {Object.entries(summary.turnCategoryAvgScores ?? {})
                                      .sort(([a], [b]) => a.localeCompare(b))
                                      .map(([category, score]) => (
                                        <span
                                          key={`${summary.runId}:${category}`}
                                          style={{
                                            fontSize: 10,
                                            border: '1px solid var(--border)',
                                            borderRadius: 999,
                                            padding: '2px 6px',
                                            color: 'var(--text-secondary)',
                                          }}
                                          title={`Avg turn ${category} score`}
                                        >
                                          {`turn:${category}:${Math.round(score * 100)}%`}
                                        </span>
                                      ))}
                                  </div>
                                </div>
                              ))}
                          </div>

                          {(() => {
                            const completed = row.summaries.filter((s) => s.status === 'completed');
                            const categories = Array.from(
                              new Set(
                                completed.flatMap((s) => Object.keys(s.turnCategoryAvgScores ?? {})),
                              ),
                            ).sort((a, b) => a.localeCompare(b));
                            const convMetrics = Array.from(
                              new Set(
                                completed.flatMap((s) => Object.keys(s.conversationMetricAvgScores ?? {})),
                              ),
                            ).sort((a, b) => a.localeCompare(b));
                            if (categories.length === 0 && convMetrics.length === 0) return null;
                            return (
                              <div style={{ overflowX: 'auto' }}>
                                <table className="eval-results-table" style={{ width: '100%', fontSize: 12 }}>
                                  <thead>
                                    <tr>
                                      <th>Trend Metric</th>
                                      {completed.map((summary, idx) => (
                                        <th key={`conv-trend-col-${summary.runId}`}>{`R${idx + 1}`}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {categories.map((category) => (
                                      <tr key={`turn-row-${category}`}>
                                        <td style={{ textTransform: 'uppercase', fontSize: 10, color: 'var(--text-muted)' }}>
                                          {`turn:${category}`}
                                        </td>
                                        {completed.map((summary) => {
                                          const score = summary.turnCategoryAvgScores?.[category];
                                          return (
                                            <td key={`${summary.runId}:turn:${category}`} style={{ fontFamily: 'var(--mono)' }}>
                                              {score === undefined ? '—' : `${Math.round(score * 100)}%`}
                                            </td>
                                          );
                                        })}
                                      </tr>
                                    ))}
                                    {convMetrics.map((metric) => (
                                      <tr key={`convmetric-row-${metric}`}>
                                        <td style={{ textTransform: 'uppercase', fontSize: 10, color: 'var(--text-muted)' }}>
                                          {`conversation:${metric}`}
                                        </td>
                                        {completed.map((summary) => {
                                          const score = summary.conversationMetricAvgScores?.[metric];
                                          return (
                                            <td key={`${summary.runId}:conversation:${metric}`} style={{ fontFamily: 'var(--mono)' }}>
                                              {score === undefined ? '—' : `${Math.round(score * 100)}%`}
                                            </td>
                                          );
                                        })}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          })()}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
    </div>
  );
}
