import { useEffect, useState, type ReactNode } from 'react';
import {
  listDatasets,
  getDatasetWithExamples,
  listRunsForDataset,
  listRunSummariesForDataset,
  getEvalResults,
  getDatasetQuality,
  type EvalDataset,
  type EvalRun,
  type DatasetExample,
  type EvalResult,
  type EvalMetricResult,
  type EvalRunPreflightReport,
  type EvaluationMetricsConfig,
} from '../api';

// ─── Types ────────────────────────────────────────────────────────────────────

type DatasetRowState = {
  dataset: EvalDataset;
  expanded: boolean;
  examples: DatasetExample[] | null;
  runs: EvalRun[] | null;
  loading: boolean;
  selectedRunId: string | null;
  selectedRunResults: EvalResult[] | null;
  selectedRunLoading: boolean;
  selectedRunError: string | null;
  quality: EvalRunPreflightReport | null;
  qualityError: string | null;
  runTrends: Array<{
    runId: string;
    agentVersion: string;
    createdAt: string;
    totalCases: number;
    passRate: number;
    avgScore: number;
    categoryAvgScores: Record<string, number>;
    categoryPassRates: Record<string, number>;
  }> | null;
  runTrendsLoading: boolean;
  runTrendsError: string | null;
};

type RunDrawerTab = 'cases' | 'failures' | 'metrics';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function avgScore(runs: EvalRun[]): string {
  const completed = runs.filter((r) => r.status === 'completed');
  if (completed.length === 0) return '—';
  return `${completed.length} run${completed.length === 1 ? '' : 's'}`;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, n) => sum + n, 0) / values.length;
}

function caseScore(result: EvalResult): number {
  return mean(result.metrics.map((m) => m.score));
}

function casePassed(result: EvalResult): boolean {
  if (result.metrics.length === 0) return false;
  return result.metrics.every((m) => m.passed);
}

function metricScoreLabel(m: EvalMetricResult): string {
  return `${m.metric}: ${(m.score * 100).toFixed(0)}%`;
}

function metricHint(metric: string): string {
  const hints: Record<string, string> = {
    exact_match: 'Exact normalized equality.',
    string_similarity: 'Levenshtein-style similarity.',
    pass_fail: 'Pass if similarity crosses threshold.',
    json_exact_match: 'Exact structural JSON equality.',
    contains_match: 'Golden text appears in output.',
    task_completion: 'Did the response satisfy the task intent.',
    argument_correctness: 'Argument-like fields are semantically correct.',
    tool_correctness: 'Expected tool intent appears correctly.',
    step_efficiency: 'Avoids unnecessary verbosity/extra steps.',
    plan_adherence: 'Follows expected step order.',
    plan_quality: 'Plan is coherent and actionable.',
    sql_exact_match: 'SQL exactly matches expected query.',
    sql_normalized_match: 'SQL matches after normalization.',
    sql_syntax_valid: 'SQL appears syntactically valid.',
    sql_columns_match: 'Selected columns align with expected SQL.',
    chart_svg_valid: 'Output has valid SVG structure.',
    chart_type_match: 'Chart type matches expected one.',
    chart_svg_similarity: 'Chart SVG close to expected.',
    chart_data_present: 'Chart contains data-carrying marks.',
    tool_called: 'Expected tool appears in output.',
    tool_args_exact: 'Tool arguments match exactly.',
    tool_args_similarity: 'Tool arguments are semantically close.',
    tool_sequence_correct: 'Tool sequence matches expected order.',
  };
  return hints[metric] ?? 'Custom metric';
}

function diffLines(
  a: string,
  b: string,
): Array<{ left: string; right: string; status: 'same' | 'changed' }> {
  const left = a.split('\n');
  const right = b.split('\n');
  const length = Math.max(left.length, right.length);
  const rows: Array<{ left: string; right: string; status: 'same' | 'changed' }> = [];
  for (let index = 0; index < length; index += 1) {
    const leftLine = left[index] ?? '';
    const rightLine = right[index] ?? '';
    rows.push({
      left: leftLine,
      right: rightLine,
      status: leftLine === rightLine ? 'same' : 'changed',
    });
  }
  return rows;
}

function tryParseJson(value: string): unknown | null {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function isStructuredChartSpec(golden: string, actual: string): boolean {
  const goldenJson = tryParseJson(golden);
  const actualJson = tryParseJson(actual);
  if (!goldenJson || !actualJson) return false;
  if (typeof goldenJson !== 'object' || typeof actualJson !== 'object') return false;
  const g = goldenJson as Record<string, unknown>;
  const a = actualJson as Record<string, unknown>;
  const looksLikeSpec =
    'selectedChartType' in g ||
    'finalChartType' in g ||
    'expectedData' in g ||
    'minDataLength' in g;
  const looksLikePipeline =
    'selection' in a ||
    'chart' in a ||
    'svg' in a ||
    'scenario' in a;
  return looksLikeSpec && looksLikePipeline;
}

function pickConfigKeys(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  const source = value as Record<string, unknown>;
  const result: Record<string, string> = {};
  for (const key of ['xKey', 'yKey', 'nameKey', 'valueKey']) {
    if (typeof source[key] === 'string' && source[key]) {
      result[key] = source[key] as string;
    }
  }
  return result;
}

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function StructuredChartSpecView({ golden, actual }: { golden: string; actual: string }) {
  const [showActualOutput, setShowActualOutput] = useState(false);
  const goldenJson = (tryParseJson(golden) ?? {}) as Record<string, unknown>;
  const actualJson = (tryParseJson(actual) ?? {}) as Record<string, unknown>;
  const selection = (actualJson.selection ?? {}) as Record<string, unknown>;
  const chart = (actualJson.chart ?? {}) as Record<string, unknown>;
  const chartConfig = (chart.config ?? {}) as Record<string, unknown>;
  const svg = typeof actualJson.svg === 'string' ? actualJson.svg : '';
  const expectedConfig = pickConfigKeys(goldenJson.config);
  const actualConfig = pickConfigKeys(chartConfig);
  const expectedData = Array.isArray(goldenJson.expectedData) ? goldenJson.expectedData : [];
  const actualData = Array.isArray(chart.data) ? chart.data : [];
  const expectedSvg = Array.isArray(goldenJson.svgMustContain)
    ? goldenJson.svgMustContain.filter((item): item is string => typeof item === 'string')
    : [];
  const matchedSvg = expectedSvg.filter((item) =>
    svg.toLowerCase().includes(item.toLowerCase()),
  );
  const expectedDataCount =
    expectedData.length > 0
      ? expectedData.length
      : typeof goldenJson.minDataLength === 'number'
        ? goldenJson.minDataLength
        : '—';

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
        <SpecCard
          label="Selected Type"
          expected={String(goldenJson.selectedChartType ?? '—')}
          actual={String(selection.chartType ?? '—')}
        />
        <SpecCard
          label="Final Type"
          expected={String(goldenJson.finalChartType ?? '—')}
          actual={String(chart.chartType ?? '—')}
        />
        <SpecCard
          label="Expected Data"
          expected={String(expectedDataCount)}
          actual={String(actualData.length)}
        />
        <SpecCard
          label="SVG Hints"
          expected={String(expectedSvg.length)}
          actual={String(matchedSvg.length)}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignItems: 'start' }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
            Expected Spec
          </div>
          <pre style={{ margin: 0, padding: 10, borderRadius: 4, background: 'var(--surface)', fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word', border: '1px solid var(--border)', maxHeight: 260, overflowY: 'auto' }}>
            {golden}
          </pre>
        </div>
        <div>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
            Rendered Chart
          </div>
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 6,
              background: 'linear-gradient(180deg, rgba(15,23,42,0.02), rgba(15,23,42,0.05))',
              padding: 12,
              overflow: 'auto',
              minHeight: 280,
            }}
          >
            {svg ? (
              <img
                src={svgToDataUri(svg)}
                alt="Rendered chart preview"
                style={{
                  display: 'block',
                  width: '100%',
                  maxWidth: 700,
                  height: 'auto',
                  margin: '0 auto',
                  background: '#fff',
                  borderRadius: 4,
                }}
              />
            ) : (
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>No SVG output available for this result.</div>
            )}
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
            Config Keys
          </div>
          <div style={{ border: '1px solid var(--border)', borderRadius: 4, overflow: 'hidden' }}>
            <table className="eval-results-table" style={{ width: '100%', fontSize: 11, margin: 0 }}>
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Expected</th>
                  <th>Actual</th>
                </tr>
              </thead>
              <tbody>
                {['xKey', 'yKey', 'nameKey', 'valueKey'].map((key) => (
                  <tr key={key}>
                    <td>{key}</td>
                    <td>{expectedConfig[key] ?? '—'}</td>
                    <td>{actualConfig[key] ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
            SVG Expected Content
          </div>
          <div style={{ border: '1px solid var(--border)', borderRadius: 4, padding: 10, background: 'var(--surface)' }}>
            {expectedSvg.length === 0 ? (
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>No SVG hints in the golden spec.</div>
            ) : (
              <div style={{ display: 'grid', gap: 6 }}>
                {expectedSvg.map((item) => {
                  const ok = matchedSvg.includes(item);
                  return (
                    <div key={item} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                      <span>{item}</span>
                      <span style={{ color: ok ? 'var(--green)' : 'var(--red)', fontWeight: 700 }}>
                        {ok ? 'Matched' : 'Missing'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div>
        <button
          type="button"
          onClick={() => setShowActualOutput((value) => !value)}
          style={{
            border: '1px solid var(--border)',
            background: 'var(--bg-card)',
            color: 'var(--text)',
            borderRadius: 6,
            padding: '8px 12px',
            fontSize: 12,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {showActualOutput ? 'Hide Actual Output' : 'Show Actual Output'}
        </button>
        {showActualOutput ? (
          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
              Actual Pipeline Result
            </div>
            <pre style={{ margin: 0, padding: 10, borderRadius: 4, background: 'var(--surface)', fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word', border: '1px solid var(--border)', maxHeight: 320, overflowY: 'auto' }}>
              {actual}
            </pre>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SpecCard({ label, expected, actual }: { label: string; expected: string; actual: string }) {
  const matches = expected === actual;
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 6, padding: 10, background: 'var(--bg-card)' }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 6 }}>
        {label}
      </div>
      <div style={{ fontSize: 11, marginBottom: 4 }}>
        <strong>Expected:</strong> {expected}
      </div>
      <div style={{ fontSize: 11, marginBottom: 6 }}>
        <strong>Actual:</strong> {actual}
      </div>
      <div style={{ fontSize: 10, fontWeight: 700, color: matches ? 'var(--green)' : 'var(--red)' }}>
        {matches ? 'Match' : 'Differs'}
      </div>
    </div>
  );
}

function CollapsibleSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      open={defaultOpen}
      style={{
        border: '1px solid var(--border)',
        borderRadius: 10,
        background: 'var(--bg-card)',
        overflow: 'hidden',
      }}
    >
      <summary
        style={{
          cursor: 'pointer',
          listStyle: 'none',
          padding: '12px 14px',
          fontSize: 11,
          fontWeight: 700,
          color: 'var(--text-muted)',
          textTransform: 'uppercase',
          letterSpacing: '.5px',
          borderBottom: '1px solid var(--border)',
          background: 'rgba(148, 163, 184, 0.06)',
        }}
      >
        {title}
      </summary>
      <div style={{ padding: 14 }}>
        {children}
      </div>
    </details>
  );
}

function CaseInspector({
  example,
  actual,
  metrics,
}: {
  example: DatasetExample | undefined;
  actual: string;
  metrics: EvalMetricResult[];
}) {
  const golden = example?.goldenOutput ?? '';
  const diff = diffLines(golden, actual);

  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border)',
      borderRadius: 10,
      padding: 14,
      display: 'grid',
      gap: 14,
      position: 'sticky',
      top: 12,
    }}>
      <div>
        <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--text-muted)', marginBottom: 6 }}>
          Input
        </div>
        <pre style={{ margin: 0, padding: 10, borderRadius: 4, background: 'var(--surface)', fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word', border: '1px solid var(--border)', maxHeight: 160, overflowY: 'auto' }}>
          {example?.input ?? '—'}
        </pre>
      </div>

      <div>
        <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--text-muted)', marginBottom: 6 }}>
          Expected vs Actual
        </div>
        {isStructuredChartSpec(golden, actual) ? (
          <StructuredChartSpecView golden={golden} actual={actual} />
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>Expected (Golden)</div>
                <pre style={{ margin: 0, padding: 10, borderRadius: 4, background: 'var(--surface)', fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word', border: '1px solid var(--border)', maxHeight: 260, overflowY: 'auto' }}>
                  {golden || '—'}
                </pre>
              </div>
              <div>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>Actual Output</div>
                <pre style={{ margin: 0, padding: 10, borderRadius: 4, background: 'var(--surface)', fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word', border: '1px solid var(--border)', maxHeight: 260, overflowY: 'auto' }}>
                  {actual || '—'}
                </pre>
              </div>
            </div>

            {diff.some((d) => d.status === 'changed') ? (
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--text-muted)', marginBottom: 6 }}>Diff (line-by-line)</div>
                <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 4 }}>
                  <table className="eval-results-table" style={{ width: '100%', fontSize: 11, margin: 0 }}>
                    <thead>
                      <tr>
                        <th>Expected</th>
                        <th>Actual</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diff.map((drow, di) => (
                        <tr
                          key={`diff-${di}`}
                          style={drow.status === 'changed' ? { background: 'rgba(220,38,38,.08)' } : undefined}
                        >
                          <td style={{ fontFamily: 'var(--mono)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: drow.status === 'changed' ? 'var(--red)' : undefined }}>{drow.left || ' '}</td>
                          <td style={{ fontFamily: 'var(--mono)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: drow.status === 'changed' ? 'var(--red)' : undefined }}>{drow.right || ' '}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--green)' }}>✓ Output matches expected exactly.</div>
            )}
          </div>
        )}
      </div>

      {metrics.length > 0 && (
        <div>
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--text-muted)', marginBottom: 6 }}>
            Metric Detail
          </div>
          <div style={{ display: 'grid', gap: 6 }}>
            {metrics.map((m) => (
              <div
                key={`metric-${m.metric}`}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'auto auto 1fr',
                  gap: 8,
                  alignItems: 'start',
                  fontSize: 11,
                }}
              >
                <span style={{ fontWeight: 700, color: m.passed ? 'var(--green)' : 'var(--red)' }}>
                  {`${Math.round(m.score * 100)}%`}
                </span>
                <span style={{ color: 'var(--text-secondary)', fontFamily: 'var(--mono)', fontSize: 10 }} title={metricHint(m.metric)}>
                  {m.metric}
                </span>
                <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                  {m.detail ?? metricHint(m.metric)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function buildMetricBreakdown(results: EvalResult[]) {
  const map = new Map<
    string,
    {
      metric: string;
      category: string;
      total: number;
      passed: number;
      scoreSum: number;
      minScore: number;
      maxScore: number;
    }
  >();
  for (const result of results) {
    for (const metric of result.metrics) {
      const key = `${metric.category}:${metric.metric}`;
      const row = map.get(key) ?? {
        metric: metric.metric,
        category: metric.category,
        total: 0,
        passed: 0,
        scoreSum: 0,
        minScore: 1,
        maxScore: 0,
      };
      row.total += 1;
      row.scoreSum += metric.score;
      if (metric.passed) row.passed += 1;
      row.minScore = Math.min(row.minScore, metric.score);
      row.maxScore = Math.max(row.maxScore, metric.score);
      map.set(key, row);
    }
  }
  return [...map.values()]
    .map((row) => ({
      ...row,
      passRate: row.total > 0 ? row.passed / row.total : 0,
      avgScore: row.total > 0 ? row.scoreSum / row.total : 0,
      failed: row.total - row.passed,
    }))
    .sort((a, b) => a.passRate - b.passRate || a.avgScore - b.avgScore);
}

function buildFailureHotspots(
  results: EvalResult[],
  indexByExampleId: Map<string, number>,
) {
  const hotspots = results.flatMap((result) =>
    result.metrics
      .filter((m) => !m.passed)
      .map((metric) => ({
        exampleId: result.exampleId,
        exampleIndex: indexByExampleId.get(result.exampleId) ?? -1,
        metric: metric.metric,
        category: metric.category,
        score: metric.score,
        detail: metric.detail ?? '',
      })),
  );
  return hotspots
    .sort((a, b) => a.score - b.score)
    .slice(0, 8);
}

const QUALITY_INSIGHT_METRICS: Partial<EvaluationMetricsConfig> = {
  sql: ['sql_syntax_valid'],
  chart: [],
  tool: ['tool_called'],
  overall: ['task_completion', 'tool_correctness', 'step_efficiency'],
};

function statusBadge(status: string) {
  const color = status === 'completed' ? '#059669' : status === 'failed' ? '#c0392b' : '#7a5c00';
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px',
      background: `${color}18`, color, border: `1px solid ${color}40`,
      borderRadius: 4, padding: '1px 6px',
    }}>
      {status}
    </span>
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function DatasetsPage({
  onNewEval,
  onCompare,
  embedded = false,
  projectId,
}: {
  onNewEval: (datasetId: string) => void;
  onCompare: (datasetName: string, versionA: string, versionB: string) => void;
  embedded?: boolean;
  projectId?: string;
}) {
  const [rows, setRows] = useState<DatasetRowState[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Track which case is selected in the inspector (key = `${datasetIdx}:${runId}:${resultId}`)
  const [selectedCaseKey, setSelectedCaseKey] = useState<string | null>(null);
  const [runDrawerTab, setRunDrawerTab] = useState<RunDrawerTab>('cases');

  // Load dataset list on mount
  useEffect(() => {
    setLoading(true);
    listDatasets(projectId)
      .then(({ datasets }) => {
        setRows(
          datasets.map((d) => ({
            dataset: d,
            expanded: false,
            examples: null,
            runs: null,
            loading: false,
            selectedRunId: null,
            selectedRunResults: null,
            selectedRunLoading: false,
            selectedRunError: null,
            quality: null,
            qualityError: null,
            runTrends: null,
            runTrendsLoading: false,
            runTrendsError: null,
          })),
        );
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [projectId]);

  function toggle(idx: number) {
    const row = rows[idx];
    if (!row) return;

    const alreadyLoaded =
      row.examples !== null && (row.quality !== null || row.qualityError !== null);

    setRows((prev) =>
      prev.map((r, i) =>
        i === idx ? { ...r, expanded: !r.expanded, loading: !alreadyLoaded && !r.expanded } : r,
      ),
    );

    if (!alreadyLoaded) {
      const id = row.dataset.id;
      Promise.all([
        getDatasetWithExamples(id).catch(() => ({ dataset: row.dataset, examples: [] as DatasetExample[] })),
        listRunsForDataset(id).catch(() => ({ runs: [] as EvalRun[] })),
        getDatasetQuality(id, QUALITY_INSIGHT_METRICS).catch((err: Error) => ({ __error: err.message } as const)),
      ]).then(([datasetResp, runsResp, qualityResp]) => {
        setRows((prev) =>
          prev.map((r, i) =>
            i === idx
              ? {
                  ...r,
                  examples: datasetResp.examples,
                  runs: runsResp.runs,
                  quality: '__error' in qualityResp ? null : qualityResp,
                  qualityError: '__error' in qualityResp ? qualityResp.__error : null,
                  loading: false,
                }
              : r,
          ),
        );
        void loadRecentRunTrends(idx, id);
      });
    }
  }

  async function loadRecentRunTrends(rowIndex: number, datasetId: string) {
    setRows((prev) =>
      prev.map((row, i) =>
        i === rowIndex
          ? { ...row, runTrendsLoading: true, runTrendsError: null }
          : row,
      ),
    );

    try {
      const { summaries } = await listRunSummariesForDataset(datasetId, 6);
      const trends = summaries
        .filter((summary) => summary.status === 'completed')
        .map((summary) => ({
          runId: summary.runId,
          agentVersion: summary.agentVersion,
          createdAt: summary.createdAt,
          totalCases: summary.totalCases,
          passRate: summary.passRate,
          avgScore: summary.avgScore,
          categoryAvgScores: summary.categoryAvgScores ?? {},
          categoryPassRates: summary.categoryPassRates ?? {},
        }));
      setRows((prev) =>
        prev.map((row, i) =>
          i === rowIndex
            ? {
                ...row,
                runTrends: trends,
                runTrendsLoading: false,
                runTrendsError: null,
              }
            : row,
        ),
      );
    } catch (err) {
      setRows((prev) =>
        prev.map((row, i) =>
          i === rowIndex
            ? {
                ...row,
                runTrends: [],
                runTrendsLoading: false,
                runTrendsError:
                  err instanceof Error
                    ? err.message
                    : 'Could not compute trends for completed runs.',
              }
            : row,
        ),
      );
    }
  }

  function openRunDetails(rowIndex: number, runId: string) {
    const row = rows[rowIndex];
    if (!row) return;

    if (row.selectedRunId === runId) {
      setSelectedCaseKey(null);
      setRunDrawerTab('cases');
      setRows((prev) =>
        prev.map((r, i) =>
          i === rowIndex
            ? {
                ...r,
                selectedRunId: null,
                selectedRunError: null,
              }
            : r,
        ),
      );
      return;
    }

    setRows((prev) =>
      prev.map((r, i) =>
        i === rowIndex
          ? {
              ...r,
              selectedRunId: runId,
              selectedRunLoading: true,
              selectedRunError: null,
            }
          : r,
      ),
    );
    setSelectedCaseKey(null);
    setRunDrawerTab('cases');

    getEvalResults(runId)
      .then(({ results }) => {
        setRows((prev) =>
          prev.map((r, i) =>
            i === rowIndex
              ? {
                  ...r,
                  selectedRunResults: results,
                  selectedRunLoading: false,
                  selectedRunError: null,
                }
              : r,
          ),
        );
      })
      .catch((err: Error) => {
        setRows((prev) =>
          prev.map((r, i) =>
            i === rowIndex
              ? {
                  ...r,
                  selectedRunLoading: false,
                  selectedRunError: err.message || 'Failed to load run results',
                }
              : r,
          ),
        );
      });
  }

  return (
    <div className={`page-shell${embedded ? ' embedded' : ''}`}>
      {!embedded ? (
        <div className="page-header">
          <div className="page-title">Datasets</div>
          <div className="page-subtitle">Custom evaluation datasets · built via UI or script</div>
        </div>
      ) : null}

      {loading && <div className="empty-state">Loading…</div>}
      {error && <div className="empty-state" style={{ color: 'var(--red)' }}>{error}</div>}

      {!loading && !error && rows.length === 0 && (
        <div className="empty-state">
          No datasets yet. Create one via the <strong>Ground Truth</strong> evaluation flow
          or run an <code>evalSuite()</code> script.
        </div>
      )}

      {!loading && rows.map((row, idx) => (
        <div
          key={row.dataset.id}
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            marginBottom: 12,
            overflow: 'hidden',
          }}
        >
          {/* Header row */}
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
              <span style={{ fontSize: 12, color: 'var(--text-muted)', flex: 2, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {row.dataset.description}
              </span>
            )}
            <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
              {fmtDate(row.dataset.createdAt)}
            </span>
            <button
              className="btn"
              style={{ fontSize: 11, padding: '4px 10px', whiteSpace: 'nowrap' }}
              onClick={(e) => { e.stopPropagation(); onNewEval(row.dataset.id); }}
            >
              ▶ Run Evaluation
            </button>
            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              {row.expanded ? '▲' : '▼'}
            </span>
          </div>

          {/* Expanded body */}
          {row.expanded && (
            <div style={{ borderTop: '1px solid var(--border)', padding: '16px' }}>
              {row.loading && <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>Loading…</div>}

              {/* Examples table */}
              {!row.loading && row.examples && (
                <div style={{ marginBottom: 20 }}>
                  <div style={{ marginBottom: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: 8 }}>
                      Dataset Quality
                    </div>
                    {row.qualityError ? (
                      <div style={{ fontSize: 12, color: 'var(--red)' }}>{row.qualityError}</div>
                    ) : row.quality ? (
                      <div
                        style={{
                          border: '1px solid var(--border)',
                          borderRadius: 8,
                          padding: 10,
                          background: 'var(--bg-card)',
                        }}
                      >
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                            gap: 8,
                            marginBottom: row.quality.issues.length > 0 ? 8 : 0,
                          }}
                        >
                          <div className="stat-card">
                            <div className="stat-value">{row.quality.totalExamples}</div>
                            <div className="stat-label">Examples</div>
                          </div>
                          <div className="stat-card">
                            <div className="stat-value">{`${Math.round(row.quality.relevanceRatio * 100)}%`}</div>
                            <div className="stat-label">Relevance</div>
                          </div>
                          <div className="stat-card">
                            <div className="stat-value">{`${Math.round(row.quality.scorableRatio * 100)}%`}</div>
                            <div className="stat-label">Scorable</div>
                          </div>
                          <div className="stat-card">
                            <div className="stat-value">{`${Math.round(row.quality.datasourceCoverageRatio * 100)}%`}</div>
                            <div className="stat-label">Datasource Hint</div>
                          </div>
                        </div>
                        {row.quality.issues.length > 0 && (
                          <div style={{ display: 'grid', gap: 4 }}>
                            {row.quality.issues.map((issue, i) => (
                              <div
                                key={`${issue.code}-${i}`}
                                style={{
                                  fontSize: 12,
                                  color: issue.severity === 'error' ? 'var(--red)' : 'var(--text-secondary)',
                                }}
                              >
                                {issue.severity === 'error' ? 'Error' : 'Warning'}: {issue.message}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Loading quality…</div>
                    )}
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: 8 }}>
                    Examples ({row.examples.length})
                  </div>
                  {row.examples.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No examples yet.</div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table className="eval-results-table" style={{ width: '100%', fontSize: 12 }}>
                        <thead>
                          <tr>
                            <th style={{ width: 32 }}>#</th>
                            <th>Input</th>
                            <th>Golden Output</th>
                          </tr>
                        </thead>
                        <tbody>
                          {row.examples.map((ex, i) => (
                            <tr key={ex.id}>
                              <td className="eval-row-num">{i + 1}</td>
                              <td className="eval-output-cell" style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {ex.input}
                              </td>
                              <td className="eval-output-cell" style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {ex.goldenOutput}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Run history */}
              {!row.loading && row.runs && (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span>Evaluation Runs ({row.runs.length}) &nbsp;·&nbsp; {avgScore(row.runs)}</span>
                    {row.runs.filter((r) => r.status === 'completed').length >= 2 && (() => {
                      const completed = [...row.runs].filter((r) => r.status === 'completed');
                      const [latest, prev] = [completed[0]!, completed[1]!];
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
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No runs yet. Click <strong>▶ Run Evaluation</strong> to start one.</div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table className="eval-results-table" style={{ width: '100%', fontSize: 12 }}>
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Agent version</th>
                            <th>Status</th>
                            <th>Agent</th>
                            <th>Created</th>
                            <th>Details</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...row.runs].reverse().map((run, i) => (
                            <tr key={run.id}>
                              <td className="eval-row-num">{row.runs!.length - i}</td>
                              <td style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>{run.agentVersion}</td>
                              <td>{statusBadge(run.status)}</td>
                              <td style={{ fontSize: 11, color: 'var(--text-muted)', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {run.agentUrl}
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(run.createdAt)}</td>
                              <td>
                                <button
                                  className="btn btn-ghost"
                                  style={{ fontSize: 11, padding: '3px 8px', whiteSpace: 'nowrap' }}
                                  disabled={run.status !== 'completed'}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openRunDetails(idx, run.id);
                                  }}
                                >
                                  {row.selectedRunId === run.id ? 'Hide' : 'View'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: 8 }}>
                      Recent Run Trends
                    </div>
                    {row.runTrendsLoading ? (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Computing trends…</div>
                    ) : row.runTrendsError ? (
                      <div style={{ fontSize: 12, color: 'var(--red)' }}>{row.runTrendsError}</div>
                    ) : row.runTrends && row.runTrends.length > 0 ? (
                      <>
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                            gap: 8,
                            marginBottom: 10,
                          }}
                        >
                          {row.runTrends.map((trend) => (
                            <div key={trend.runId} className="stat-card" style={{ padding: 10 }}>
                              <div style={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--text-secondary)', marginBottom: 6 }}>
                                {trend.agentVersion}
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
                                <span style={{ color: 'var(--text-muted)' }}>Pass rate</span>
                                <strong>{`${Math.round(trend.passRate * 100)}%`}</strong>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
                                <span style={{ color: 'var(--text-muted)' }}>Avg score</span>
                                <strong>{`${Math.round(trend.avgScore * 100)}%`}</strong>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 6 }}>
                                <span style={{ color: 'var(--text-muted)' }}>Cases</span>
                                <strong>{trend.totalCases}</strong>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                {Object.entries(trend.categoryAvgScores)
                                  .sort(([a], [b]) => a.localeCompare(b))
                                  .map(([category, score]) => (
                                    <span
                                      key={`${trend.runId}:${category}`}
                                      style={{
                                        fontSize: 10,
                                        border: '1px solid var(--border)',
                                        borderRadius: 999,
                                        padding: '2px 6px',
                                        color: 'var(--text-secondary)',
                                      }}
                                      title={`Avg ${category} score`}
                                    >
                                      {`${category}:${Math.round(score * 100)}%`}
                                    </span>
                                  ))}
                              </div>
                            </div>
                          ))}
                        </div>

                        {(() => {
                          const trends = row.runTrends ?? [];
                          const categories = Array.from(
                            new Set(
                              trends.flatMap((trend) =>
                                Object.keys(trend.categoryAvgScores),
                              ),
                            ),
                          ).sort((a, b) => a.localeCompare(b));
                          if (categories.length === 0) return null;
                          return (
                            <div style={{ overflowX: 'auto' }}>
                              <table className="eval-results-table" style={{ width: '100%', fontSize: 12 }}>
                                <thead>
                                  <tr>
                                    <th>Metric Category</th>
                                    {trends.map((trend, idx) => (
                                      <th key={`trend-col-${trend.runId}`}>
                                        {`R${idx + 1}`}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {categories.map((category) => (
                                    <tr key={`trend-row-${category}`}>
                                      <td style={{ textTransform: 'uppercase', fontSize: 10, color: 'var(--text-muted)' }}>
                                        {category}
                                      </td>
                                      {trends.map((trend) => {
                                        const score = trend.categoryAvgScores[category];
                                        return (
                                          <td key={`${trend.runId}:${category}`} style={{ fontFamily: 'var(--mono)' }}>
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
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No completed run trends yet.</div>
                    )}
                  </div>

                  {row.selectedRunId && (
                    <div
                      style={{
                        position: 'fixed',
                        inset: 0,
                        background: 'rgba(2, 6, 23, 0.62)',
                        backdropFilter: 'blur(3px)',
                        zIndex: 60,
                        display: 'flex',
                        justifyContent: 'flex-end',
                      }}
                      onClick={() => openRunDetails(idx, row.selectedRunId!)}
                    >
                      <div
                        style={{
                          width: 'min(1100px, 88vw)',
                          height: '100vh',
                          background: 'linear-gradient(180deg, rgba(255,255,255,0.98), rgba(248,250,252,0.98))',
                          borderLeft: '1px solid var(--border)',
                          boxShadow: '-20px 0 60px rgba(15, 23, 42, 0.28)',
                          overflowY: 'auto',
                          padding: 20,
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, paddingBottom: 12, borderBottom: '1px solid var(--border)' }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>
                              Run Results
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {row.dataset.name} · {row.runs?.find((r) => r.id === row.selectedRunId)?.agentVersion ?? row.selectedRunId}
                            </div>
                          </div>
                          <button
                            className="btn btn-ghost"
                            style={{ fontSize: 12, padding: '6px 10px' }}
                            onClick={() => openRunDetails(idx, row.selectedRunId!)}
                          >
                            Close
                          </button>
                        </div>
                      {row.selectedRunLoading && (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Loading run details…</div>
                      )}
                      {row.selectedRunError && (
                        <div style={{ fontSize: 12, color: 'var(--red)' }}>{row.selectedRunError}</div>
                      )}
                      {!row.selectedRunLoading && !row.selectedRunError && row.selectedRunResults && (() => {
                        const selectedRun = row.runs?.find((r) => r.id === row.selectedRunId) ?? null;
                        const exampleMap = new Map((row.examples ?? []).map((ex) => [ex.id, ex]));
                        const indexByExampleId = new Map((row.examples ?? []).map((ex, i) => [ex.id, i + 1]));
                        const scoreValues = row.selectedRunResults.map(caseScore);
                        const passCount = row.selectedRunResults.filter(casePassed).length;
                        const avg = mean(scoreValues);
                        const ordered = [...row.selectedRunResults].sort((a, b) => {
                          const ai = (row.examples ?? []).findIndex((ex) => ex.id === a.exampleId);
                          const bi = (row.examples ?? []).findIndex((ex) => ex.id === b.exampleId);
                          return ai - bi;
                        });
                        const metricBreakdown = buildMetricBreakdown(row.selectedRunResults);
                        const failureHotspots = buildFailureHotspots(
                          row.selectedRunResults,
                          indexByExampleId,
                        );

                        return (
                          <div>
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                                gap: 8,
                                marginBottom: 10,
                              }}
                            >
                              <div className="stat-card">
                                <div className="stat-value">{row.selectedRunResults.length}</div>
                                <div className="stat-label">Cases</div>
                              </div>
                              <div className="stat-card">
                                <div className="stat-value">{passCount}</div>
                                <div className="stat-label">Passed</div>
                              </div>
                              <div className="stat-card">
                                <div className="stat-value">{row.selectedRunResults.length === 0 ? '0%' : `${Math.round((passCount / row.selectedRunResults.length) * 100)}%`}</div>
                                <div className="stat-label">Pass Rate</div>
                              </div>
                              <div className="stat-card">
                                <div className="stat-value">{`${Math.round(avg * 100)}%`}</div>
                                <div className="stat-label">Avg Score</div>
                              </div>
                            </div>

                            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>
                              Run {selectedRun?.agentVersion ?? row.selectedRunId}
                            </div>

                            <div style={{ display: 'flex', gap: 8, marginBottom: 14, borderBottom: '1px solid var(--border)', paddingBottom: 12 }}>
                              {([
                                ['cases', 'Cases'],
                                ['failures', 'Failures'],
                                ['metrics', 'Metrics'],
                              ] as Array<[RunDrawerTab, string]>).map(([tabKey, label]) => {
                                const active = runDrawerTab === tabKey;
                                return (
                                  <button
                                    key={tabKey}
                                    type="button"
                                    onClick={() => setRunDrawerTab(tabKey)}
                                    style={{
                                      border: '1px solid var(--border)',
                                      background: active ? 'var(--surface-elevated)' : 'var(--bg-card)',
                                      color: 'var(--text)',
                                      borderRadius: 999,
                                      padding: '8px 12px',
                                      fontSize: 12,
                                      fontWeight: active ? 700 : 600,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>

                            {runDrawerTab === 'metrics' ? (
                              <div style={{ border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg-card)', padding: 14 }}>
                                {metricBreakdown.length === 0 ? (
                                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No metrics available.</div>
                                ) : (
                                  <div style={{ overflowX: 'auto' }}>
                                    <table className="eval-results-table" style={{ width: '100%', fontSize: 12 }}>
                                      <thead>
                                        <tr>
                                          <th>Metric</th>
                                          <th>Category</th>
                                          <th>Pass Rate</th>
                                          <th>Avg Score</th>
                                          <th>Failed Cases</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {metricBreakdown.map((m) => (
                                          <tr key={`${m.category}:${m.metric}`}>
                                            <td title={metricHint(m.metric)}>{m.metric}</td>
                                            <td style={{ textTransform: 'uppercase', fontSize: 10, color: 'var(--text-muted)' }}>{m.category}</td>
                                            <td>
                                              <span style={{ color: m.passRate >= 0.8 ? 'var(--green)' : m.passRate >= 0.5 ? 'var(--text-secondary)' : 'var(--red)', fontWeight: 700 }}>
                                                {`${Math.round(m.passRate * 100)}%`}
                                              </span>
                                            </td>
                                            <td style={{ fontFamily: 'var(--mono)' }}>{m.avgScore.toFixed(2)}</td>
                                            <td>{m.failed}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            ) : null}

                            {runDrawerTab === 'failures' ? (
                              <div style={{ border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg-card)', padding: 14 }}>
                                {failureHotspots.length === 0 ? (
                                  <div style={{ fontSize: 12, color: 'var(--green)' }}>No failing metrics in this run.</div>
                                ) : (
                                  <div style={{ overflowX: 'auto' }}>
                                    <table className="eval-results-table" style={{ width: '100%', fontSize: 12 }}>
                                      <thead>
                                        <tr>
                                          <th>Case</th>
                                          <th>Metric</th>
                                          <th>Score</th>
                                          <th>Detail</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {failureHotspots.map((h, i) => (
                                          <tr key={`${h.exampleId}:${h.metric}:${i}`}>
                                            <td>{h.exampleIndex > 0 ? `#${h.exampleIndex}` : h.exampleId.slice(0, 8)}</td>
                                            <td title={metricHint(h.metric)}>{h.metric}</td>
                                            <td style={{ color: 'var(--red)', fontWeight: 700 }}>{h.score.toFixed(2)}</td>
                                            <td className="eval-output-cell" style={{ maxWidth: 340 }}>
                                              {h.detail || 'No detail'}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            ) : null}

                            {runDrawerTab === 'cases' ? (() => {
                              const defaultCaseKey =
                                ordered.length > 0 ? `${idx}:${row.selectedRunId}:${ordered[0]!.id}` : null;
                              const activeCaseKey =
                                selectedCaseKey && ordered.some((result) => `${idx}:${row.selectedRunId}:${result.id}` === selectedCaseKey)
                                  ? selectedCaseKey
                                  : defaultCaseKey;
                              const activeResult =
                                ordered.find((result) => `${idx}:${row.selectedRunId}:${result.id}` === activeCaseKey) ?? null;
                              const activeExample = activeResult ? exampleMap.get(activeResult.exampleId) : undefined;

                              return (
                                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(360px, 42%) minmax(0, 1fr)', gap: 12, alignItems: 'start' }}>
                                  <div style={{ display: 'grid', gap: 10 }}>
                                    <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden', background: 'var(--bg-card)' }}>
                                      <div style={{ maxHeight: 780, overflowY: 'auto' }}>
                                        <table className="eval-results-table" style={{ width: '100%', fontSize: 12, margin: 0 }}>
                                          <thead>
                                            <tr>
                                              <th>#</th>
                                              <th>Case</th>
                                              <th>Status</th>
                                              <th>Score</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {ordered.map((result, i) => {
                                              const example = exampleMap.get(result.exampleId);
                                              const score = caseScore(result);
                                              const passed = casePassed(result);
                                              const caseKey = `${idx}:${row.selectedRunId}:${result.id}`;
                                              const isSelected = activeCaseKey === caseKey;
                                              return (
                                                <tr
                                                  key={result.id}
                                                  onClick={() => setSelectedCaseKey(caseKey)}
                                                  style={{
                                                    cursor: 'pointer',
                                                    background: isSelected ? 'var(--surface-elevated)' : undefined,
                                                  }}
                                                  title="View case detail"
                                                >
                                                  <td className="eval-row-num">{i + 1}</td>
                                                  <td style={{ maxWidth: 260 }}>
                                                    <div style={{ display: 'grid', gap: 2 }}>
                                                      <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {result.exampleId}
                                                      </span>
                                                      <span style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {example?.input ?? '—'}
                                                      </span>
                                                    </div>
                                                  </td>
                                                  <td>
                                                    <span style={{ color: passed ? 'var(--green)' : 'var(--red)', fontWeight: 700 }}>
                                                      {passed ? 'PASS' : 'FAIL'}
                                                    </span>
                                                  </td>
                                                  <td>
                                                    <span style={{ color: passed ? 'var(--green)' : 'var(--red)', fontWeight: 700 }}>
                                                      {`${Math.round(score * 100)}%`}
                                                    </span>
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      </div>
                                    </div>

                                    {activeResult ? (
                                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                        {activeResult.metrics.map((m) => (
                                          <span
                                            key={`${activeResult.id}-${m.metric}`}
                                            style={{
                                              fontSize: 10,
                                              border: '1px solid var(--border)',
                                              borderRadius: 999,
                                              padding: '2px 6px',
                                              color: m.passed ? 'var(--green)' : 'var(--red)',
                                              background: 'var(--bg-card)',
                                            }}
                                            title={m.detail ?? metricHint(m.metric)}
                                          >
                                            {metricScoreLabel(m)}
                                          </span>
                                        ))}
                                      </div>
                                    ) : null}
                                  </div>

                                  <div>
                                    {activeResult ? (
                                      <CaseInspector
                                        example={activeExample}
                                        actual={activeResult.agentOutput ?? ''}
                                        metrics={activeResult.metrics}
                                      />
                                    ) : (
                                      <div style={{ border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg-card)', padding: 16, fontSize: 12, color: 'var(--text-muted)' }}>
                                        Select a case to inspect its result.
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })() : null}
                          </div>
                        );
                      })()}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
