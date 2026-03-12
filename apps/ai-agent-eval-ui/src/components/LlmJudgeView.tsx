import { useEffect, useMemo, useState } from 'react';
import {
  bulkDeleteJudgeEvals,
  fetchJudgeInteractionDetail,
  fetchJudgeInteractions,
  type JudgeFilters,
  type JudgeInteractionDetail,
  type JudgeInteractionRow,
} from '../api';
import JsonViewer from './JsonViewer';

const STORAGE_KEY = 'llmJudgeViewPrefs/v1';

type TableSort = NonNullable<JudgeFilters['sortBy']>;
type SortDir = NonNullable<JudgeFilters['sortDir']>;

type StoredPrefs = {
  filters: JudgeFilters;
  visibleColumns: string[];
};

const DEFAULT_FILTERS: JudgeFilters = {
  sortBy: 'created_at',
  sortDir: 'desc',
};

const ALL_COLUMNS = [
  'created_at',
  'task_type',
  'app',
  'env',
  'agent',
  'model',
  'judge_model',
  'overall_score',
  'overall_confidence',
] as const;

export default function LlmJudgeView() {
  const [filters, setFilters] = useState<JudgeFilters>(DEFAULT_FILTERS);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(Array.from(ALL_COLUMNS));
  const [rows, setRows] = useState<JudgeInteractionRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedInteractionId, setSelectedInteractionId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JudgeInteractionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [judgeStatus, setJudgeStatus] = useState<'idle' | 'judging'>('idle');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  // Load persisted prefs
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as StoredPrefs;
      setFilters({ ...DEFAULT_FILTERS, ...parsed.filters });
      setVisibleColumns(
        parsed.visibleColumns?.length ? parsed.visibleColumns : Array.from(ALL_COLUMNS),
      );
    } catch {
      // ignore
    }
  }, []);

  // Persist prefs
  useEffect(() => {
    const payload: StoredPrefs = {
      filters,
      visibleColumns,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  }, [filters, visibleColumns]);

  // Fetch table data (polling)
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const { rows } = await fetchJudgeInteractions(filters);
        if (cancelled) return;
        setRows(rows);
        const newest = rows[0]?.createdAt ? new Date(rows[0].createdAt).getTime() : 0;
        const now = Date.now();
        setJudgeStatus(newest && now - newest < 30_000 ? 'judging' : 'idle');
        setLastUpdatedAt(now);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    const interval = window.setInterval(load, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [
    filters.taskType,
    filters.env,
    filters.app,
    filters.agent,
    filters.model,
    filters.judgeModel,
    filters.from,
    filters.to,
    filters.metricName,
    filters.metricOp,
    filters.metricThreshold,
    filters.sortBy,
    filters.sortDir,
  ]);

  // Load detail when selection changes
  useEffect(() => {
    if (!selectedInteractionId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    fetchJudgeInteractionDetail(selectedInteractionId)
      .then(({ detail }) => {
        if (!cancelled) setDetail(detail);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedInteractionId]);

  const allSelected =
    rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
  const someSelected = rows.some((r) => selectedIds.has(r.id));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(rows.map((r) => r.id)));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleColsSet = useMemo(() => new Set(visibleColumns), [visibleColumns]);

  const stats = useMemo(() => {
    if (!rows.length) {
      return { total: 0, avgScore: 0, passRate: 0, failRate: 0 };
    }
    const total = rows.length;
    const sum = rows.reduce((acc, r) => acc + (r.overallScore ?? 0), 0);
    const avgScore = sum / total;
    const passCount = rows.filter((r) => r.overallScore >= 0.7).length;
    const passRate = (passCount / total) * 100;
    const failRate = 100 - passRate;
    return { total, avgScore, passRate, failRate };
  }, [rows]);

  const handleDeleteSelected = async () => {
    if (!selectedIds.size) return;
    if (!window.confirm(`Delete ${selectedIds.size} evaluations? This cannot be undone.`)) {
      return;
    }
    try {
      await bulkDeleteJudgeEvals(Array.from(selectedIds));
      setRows((prev) => prev.filter((r) => !selectedIds.has(r.id)));
      setSelectedIds(new Set());
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopySummary = () => {
    const selectedRows = rows.filter((r) => selectedIds.has(r.id));
    if (!selectedRows.length) return;
    const text = selectedRows
      .map(
        (r) =>
          `[${r.createdAt}] ${r.app}/${r.env} ${r.taskType} agent=${r.agentName}@${r.agentVersion} model=${r.modelName}@${r.modelVersion ?? 'unknown'} score=${r.overallScore.toFixed(
            3,
          )} conf=${r.overallConfidence ?? 'n/a'} judge=${r.judgeModel}`,
      )
      .join('\n');
    navigator.clipboard.writeText(text).catch(() => {});
  };

  const handleExportCsv = () => {
    const selectedRows = rows.filter((r) => selectedIds.has(r.id));
    if (!selectedRows.length) return;
    const header = [
      'created_at',
      'task_type',
      'app',
      'env',
      'agent_name',
      'agent_version',
      'model_name',
      'model_version',
      'judge_model',
      'overall_score',
      'overall_confidence',
      'interaction_id',
      'eval_id',
    ];
    const lines = [header.join(',')];
    selectedRows.forEach((r) => {
      lines.push(
        [
          r.createdAt,
          r.taskType,
          r.app,
          r.env,
          r.agentName,
          r.agentVersion,
          r.modelName,
          r.modelVersion ?? '',
          r.judgeModel,
          r.overallScore,
          r.overallConfidence ?? '',
          r.interactionId,
          r.id,
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(','),
      );
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'llm-judge-evals.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const liveLabel = judgeStatus === 'judging' ? 'Judging…' : 'Idle';

  const handleSort = (col: TableSort) => {
    setFilters((prev) => {
      const current = prev.sortBy ?? 'created_at';
      const dir: SortDir =
        current === col && prev.sortDir === 'desc' ? 'asc' : 'desc';
      return { ...prev, sortBy: col, sortDir: dir };
    });
  };

  const toggleColumn = (key: string) => {
    setVisibleColumns((prev) => {
      const set = new Set(prev);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      return Array.from(set);
    });
  };

  return (
    <div className="page llm-judge-page">
      <div className="page-header">
        <div>
          <div className="page-title">LLM Judge</div>
          <div className="page-subtitle">
            LLM-as-a-judge evaluations over live interactions
          </div>
        </div>
        <div className="judge-status">
          <span
            className={`judge-dot${judgeStatus === 'judging' ? ' pulse' : ''}`}
            aria-hidden="true"
          />
          <span>{liveLabel}</span>
          {lastUpdatedAt && (
            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
              · Last update {new Date(lastUpdatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-value">{stats.total}</div>
          <div className="stat-label">Judged Interactions</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{stats.avgScore.toFixed(3)}</div>
          <div className="stat-label">Average Score</div>
        </div>
        <div className="stat-card">
          <div
            className="stat-value"
            style={{
              color:
                stats.passRate >= 80
                  ? 'var(--green)'
                  : stats.passRate >= 60
                    ? 'var(--amber)'
                    : 'var(--red)',
            }}
          >
            {stats.passRate.toFixed(1)}%
          </div>
          <div className="stat-label">Pass Rate (≥ 0.7)</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{stats.failRate.toFixed(1)}%</div>
          <div className="stat-label">Failure Rate</div>
        </div>
      </div>

      <div className="llm-judge-layout">
        <div className="llm-judge-left">
          <div className="filter-bar">
            <div className="filter-group">
              <div className="filter-field">
                <label>Task type</label>
                <input
                  value={filters.taskType ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, taskType: e.target.value || undefined }))
                  }
                  placeholder="e.g. code_help"
                />
              </div>
              <div className="filter-field">
                <label>Env</label>
                <input
                  value={filters.env ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, env: e.target.value || undefined }))
                  }
                  placeholder="prod / staging / dev"
                />
              </div>
              <div className="filter-field">
                <label>App</label>
                <input
                  value={filters.app ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, app: e.target.value || undefined }))
                  }
                  placeholder="app id"
                />
              </div>
            </div>
            <div className="filter-group">
              <div className="filter-field">
                <label>Agent</label>
                <input
                  value={filters.agent ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, agent: e.target.value || undefined }))
                  }
                  placeholder="agent name"
                />
              </div>
              <div className="filter-field">
                <label>Model</label>
                <input
                  value={filters.model ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, model: e.target.value || undefined }))
                  }
                  placeholder="model name"
                />
              </div>
              <div className="filter-field">
                <label>Judge model</label>
                <input
                  value={filters.judgeModel ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      judgeModel: e.target.value || undefined,
                    }))
                  }
                  placeholder="judge model"
                />
              </div>
            </div>
            <div className="filter-group">
              <div className="filter-field">
                <label>From</label>
                <input
                  type="datetime-local"
                  value={filters.from ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, from: e.target.value || undefined }))
                  }
                />
              </div>
              <div className="filter-field">
                <label>To</label>
                <input
                  type="datetime-local"
                  value={filters.to ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, to: e.target.value || undefined }))
                  }
                />
              </div>
              <div className="filter-field">
                <label>Metric filter</label>
                <div className="metric-filter-row">
                  <input
                    placeholder="metric name"
                    value={filters.metricName ?? ''}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        metricName: e.target.value || undefined,
                      }))
                    }
                  />
                  <select
                    value={filters.metricOp ?? 'lt'}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        metricOp: e.target.value as JudgeFilters['metricOp'],
                      }))
                    }
                  >
                    <option value="lt">&lt;</option>
                    <option value="lte">&lt;=</option>
                    <option value="gt">&gt;</option>
                    <option value="gte">&gt;=</option>
                    <option value="eq">=</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={1}
                    value={filters.metricThreshold ?? ''}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        metricThreshold:
                          e.target.value === '' ? undefined : Number(e.target.value),
                      }))
                    }
                  />
                </div>
              </div>
              <div className="filter-actions">
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setFilters(DEFAULT_FILTERS);
                  }}
                >
                  Reset
                </button>
              </div>
            </div>
          </div>

          <div className="llm-judge-table-header">
            <div className="llm-judge-table-title">
              {loading ? 'Loading…' : `Judged interactions (${rows.length})`}
              {error ? (
                <span style={{ marginLeft: 8, color: 'var(--red)' }}>{error}</span>
              ) : null}
            </div>
            <div className="llm-judge-column-toggle">
              <details>
                <summary>Columns</summary>
                <div className="column-toggle-menu">
                  {ALL_COLUMNS.map((col) => (
                    <label key={col} className="column-toggle-item">
                      <input
                        type="checkbox"
                        checked={visibleColsSet.has(col)}
                        onChange={() => toggleColumn(col)}
                      />
                      <span>{col}</span>
                    </label>
                  ))}
                </div>
              </details>
            </div>
          </div>

          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                    />
                  </th>
                  {visibleColsSet.has('created_at') && (
                    <th onClick={() => handleSort('created_at')}>Created</th>
                  )}
                  {visibleColsSet.has('task_type') && <th>Task</th>}
                  {visibleColsSet.has('app') && <th>App</th>}
                  {visibleColsSet.has('env') && <th>Env</th>}
                  {visibleColsSet.has('agent') && <th>Agent</th>}
                  {visibleColsSet.has('model') && <th>Model</th>}
                  {visibleColsSet.has('judge_model') && <th>Judge model</th>}
                  {visibleColsSet.has('overall_score') && (
                    <th onClick={() => handleSort('overall_score')}>Overall score</th>
                  )}
                  {visibleColsSet.has('overall_confidence') && (
                    <th onClick={() => handleSort('overall_confidence')}>
                      Confidence
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const selected = selectedIds.has(row.id);
                  const score = row.overallScore;
                  const conf = row.overallConfidence;
                  const scoreColor =
                    score >= 0.7
                      ? 'var(--green)'
                      : score >= 0.4
                        ? 'var(--amber)'
                        : 'var(--red)';
                  const confLabel =
                    conf == null
                      ? 'Unknown'
                      : conf >= 0.8
                        ? 'High'
                        : conf < 0.5
                          ? 'Low'
                          : 'Medium';
                  const confClass =
                    conf == null
                      ? 'conf-unknown'
                      : conf >= 0.8
                        ? 'conf-high'
                        : conf < 0.5
                          ? 'conf-low'
                          : 'conf-unknown';
                  return (
                    <tr
                      key={row.id}
                      className={selected ? 'row-selected' : ''}
                      onClick={() => setSelectedInteractionId(row.interactionId)}
                    >
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleOne(row.id)}
                        />
                      </td>
                      {visibleColsSet.has('created_at') && (
                        <td>{new Date(row.createdAt).toLocaleString()}</td>
                      )}
                      {visibleColsSet.has('task_type') && <td>{row.taskType}</td>}
                      {visibleColsSet.has('app') && <td>{row.app}</td>}
                      {visibleColsSet.has('env') && <td>{row.env}</td>}
                      {visibleColsSet.has('agent') && (
                        <td>
                          {row.agentName}@{row.agentVersion}
                        </td>
                      )}
                      {visibleColsSet.has('model') && (
                        <td>
                          {row.modelName}
                          {row.modelVersion ? `@${row.modelVersion}` : ''}
                        </td>
                      )}
                      {visibleColsSet.has('judge_model') && (
                        <td>{row.judgeModel}</td>
                      )}
                      {visibleColsSet.has('overall_score') && (
                        <td>
                          <div className="score-cell">
                            <div className="score-bar">
                              <div
                                className="score-fill"
                                style={{
                                  width: `${Math.max(
                                    0,
                                    Math.min(1, score),
                                  ) * 100}%`,
                                  background: scoreColor,
                                }}
                              />
                            </div>
                            <span className="score-text">
                              {score.toFixed(3)}
                            </span>
                          </div>
                        </td>
                      )}
                      {visibleColsSet.has('overall_confidence') && (
                        <td>
                          <span className={`conf-badge ${confClass}`}>
                            {conf != null
                              ? `${confLabel} ${(conf * 100).toFixed(1)}%`
                              : 'Unknown'}
                          </span>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={ALL_COLUMNS.length + 1}>
                      <div className="empty-state">No judged interactions yet.</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {someSelected && (
            <div className="bulk-bar">
              <span>{selectedIds.size} selected</span>
              <button onClick={handleCopySummary}>Copy summary</button>
              <button onClick={handleExportCsv}>Export CSV</button>
              <button className="danger" onClick={handleDeleteSelected}>
                Delete
              </button>
            </div>
          )}
        </div>

        <div className="llm-judge-right">
          {detailLoading && <div className="empty-state">Loading evaluation…</div>}
          {!detailLoading && !detail && (
            <div className="empty-state">
              Select an interaction to inspect its evaluation.
            </div>
          )}
          {!detailLoading && detail && <LlmJudgeDetailPanel detail={detail} />}
        </div>
      </div>
    </div>
  );
}

function LlmJudgeDetailPanel({ detail }: { detail: JudgeInteractionDetail }) {
  const overall = detail.overallConfidence;
  return (
    <div className="llm-detail">
      <div className="llm-detail-header">
        <div>
          <div className="llm-detail-title">
            {detail.taskType} · {detail.app}/{detail.env}
          </div>
          <div className="llm-detail-subtitle">
            Agent {detail.agentName}@{detail.agentVersion} · Model {detail.modelName}
            {detail.modelVersion ? `@${detail.modelVersion}` : ''} ·{' '}
            {new Date(detail.createdAt).toLocaleString()}
          </div>
        </div>
        <div className="llm-detail-rubric">
          Rubric {detail.rubricId}@{detail.rubricVersion}
        </div>
      </div>

      <div className="llm-prompts">
        <details open>
          <summary>System Prompt</summary>
          <pre className="prompt-box">{detail.systemPrompt}</pre>
        </details>
        <details>
          <summary>User Prompt</summary>
          <pre className="prompt-box">{detail.userPrompt}</pre>
        </details>
      </div>

      <div className="llm-metrics">
        {overall != null && (
          <div className="overall-confidence">
            Overall confidence: {(overall * 100).toFixed(1)}%
          </div>
        )}
        <div className="metrics-grid">
          {detail.metrics.map((m) => {
            const pct = Math.max(0, Math.min(1, m.score));
            const color =
              pct >= 0.8 ? 'var(--green)' : pct >= 0.6 ? 'var(--amber)' : 'var(--red)';
            return (
              <div key={m.metricName} className="metric-card">
                <div className="metric-header">
                  <span className="metric-name">{m.metricName}</span>
                  {m.label && (
                    <span className={`metric-badge metric-${m.label}`}>
                      {m.label}
                    </span>
                  )}
                </div>
                <div className="metric-score-bar">
                  <div
                    className="metric-score-fill"
                    style={{ width: `${pct * 100}%`, backgroundColor: color }}
                  />
                  <span className="metric-score-text">{m.score.toFixed(3)}</span>
                </div>
                {m.reason && <div className="metric-reason">{m.reason}</div>}
                {m.details && Object.keys(m.details).length > 0 && (
                  <div className="metric-details">
                    <JsonViewer
                      id={`metric-${detail.interactionId}-${m.metricName}`}
                      label="Details"
                      value={JSON.stringify(m.details, null, 2)}
                      defaultMode="json"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <details className="llm-raw">
        <summary>Raw judge response</summary>
        <JsonViewer
          id={`raw-${detail.interactionId}`}
          label="Raw"
          value={JSON.stringify(detail.rawResponse ?? null, null, 2)}
          defaultMode="raw"
        />
      </details>
    </div>
  );
}

