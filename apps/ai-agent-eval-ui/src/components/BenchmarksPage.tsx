import { useEffect, useMemo, useState } from 'react';
import {
  fetchBenchmarkMeta,
  getDatasetWithExamples,
  getEvalResults,
  listBenchmarkRuns,
  type BenchmarkMeta,
  type BenchmarkRun,
  type DatasetExample,
  type EvalResult,
} from '../api';
import BenchmarkRunDetail from './BenchmarkRunDetail';

type Props = {
  projectId?: string;
};

function pct(value: number): string {
  return `${Math.round((Number.isFinite(value) ? value : 0) * 100)}%`;
}

function avg(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export default function BenchmarksPage({ projectId }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<BenchmarkRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<BenchmarkRun | null>(null);
  const [selectedResults, setSelectedResults] = useState<EvalResult[]>([]);
  const [selectedMeta, setSelectedMeta] = useState<BenchmarkMeta | null>(null);
  const [selectedExamples, setSelectedExamples] = useState<DatasetExample[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => {
    setLoading(true);
    setError(null);
    listBenchmarkRuns({ projectId })
      .then(({ runs: nextRuns }) => setRuns(nextRuns))
      .catch((err: Error) => setError(err.message || 'Failed to load benchmark runs'))
      .finally(() => setLoading(false));
  }, [projectId]);

  const visibleRuns = useMemo(
    () =>
      runs.filter((run) => {
        if (statusFilter === 'all') return true;
        return run.status === statusFilter;
      }),
    [runs, statusFilter],
  );

  const summary = useMemo(
    () => ({
      totalRuns: runs.length,
      completedRuns: runs.filter((run) => run.status === 'completed').length,
      latestRun: runs[0]?.createdAt ?? null,
      avgExampleCount: avg(
        runs
          .map((run) => run.benchmarkMeta?.exampleCount)
          .filter((value): value is number => typeof value === 'number'),
      ),
    }),
    [runs],
  );

  async function openRun(run: BenchmarkRun) {
    setSelectedRun(run);
    setDetailLoading(true);
    setError(null);
    try {
      const [resultsResp, metaResp, datasetResp] = await Promise.all([
        getEvalResults(run.id),
        fetchBenchmarkMeta(run.id),
        getDatasetWithExamples(run.datasetId),
      ]);
      setSelectedResults(resultsResp.results);
      // Prefer freshly-fetched meta; fall back to what's embedded on the run row
      setSelectedMeta(metaResp.benchmarkMeta ?? run.benchmarkMeta);
      setSelectedExamples(datasetResp.examples);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load benchmark run detail');
      // Keep selectedRun so the Back button is still accessible; results may be partial
      setSelectedResults([]);
      setSelectedMeta(run.benchmarkMeta);
      setSelectedExamples([]);
    } finally {
      setDetailLoading(false);
    }
  }

  const effectiveMeta = selectedMeta ?? selectedRun?.benchmarkMeta ?? null;

  if (selectedRun && effectiveMeta) {
    return (
      <>
        {error ? (
          <div style={{ padding: '8px 0', color: 'var(--red)', fontSize: 12 }}>
            Warning: {error}. Showing available data.
          </div>
        ) : null}
        {detailLoading ? (
          <div className="empty-state">Loading benchmark detail…</div>
        ) : null}
        <BenchmarkRunDetail
          run={selectedRun}
          results={selectedResults}
          benchmarkMeta={effectiveMeta}
          examples={selectedExamples}
          onBack={() => {
            setSelectedRun(null);
            setSelectedResults([]);
            setSelectedMeta(null);
            setSelectedExamples([]);
            setError(null);
          }}
        />
      </>
    );
  }

  return (
    <div className="workspace-section">
      <div className="page-header">
        <div className="page-title">Benchmarks</div>
        <div className="page-subtitle">Model benchmark runs with structural SQL scoring and benchmark-specific drill-down.</div>
      </div>

      <div className="stats-grid" style={{ marginBottom: 12 }}>
        <div className="stat-card">
          <div className="stat-value">{summary.totalRuns}</div>
          <div className="stat-label">Benchmark Runs</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{summary.completedRuns}</div>
          <div className="stat-label">Completed</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{summary.avgExampleCount ? Math.round(summary.avgExampleCount) : '—'}</div>
          <div className="stat-label">Avg Example Count</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{summary.latestRun ? new Date(summary.latestRun).toLocaleDateString() : '—'}</div>
          <div className="stat-label">Latest Run</div>
        </div>
      </div>

      <div className="filter-bar">
        <div className="filter-group">
          <div className="filter-field">
            <label>Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="pending">Pending</option>
              <option value="running">Running</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
            </select>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="empty-state">Loading benchmark runs…</div>
      ) : error ? (
        <div className="empty-state" style={{ color: 'var(--red)' }}>{error}</div>
      ) : visibleRuns.length === 0 ? (
        <div className="empty-state">No benchmark runs found for this project yet.</div>
      ) : (
        <div className="eval-results-table-wrap">
          <table className="eval-results-table">
            <thead>
              <tr>
                <th>Benchmark</th>
                <th>Dataset</th>
                <th>Version</th>
                <th>Split</th>
                <th>Examples</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {visibleRuns.map((run) => (
                <tr key={run.id} onClick={() => void openRun(run)} style={{ cursor: 'pointer' }}>
                  <td>{run.benchmarkMeta?.benchmarkId ?? 'benchmark'}</td>
                  <td>{run.datasetName}</td>
                  <td>{run.agentVersion}</td>
                  <td>{run.benchmarkMeta?.split ?? '—'}</td>
                  <td>{run.benchmarkMeta?.exampleCount ?? '—'}</td>
                  <td>{run.status}</td>
                  <td>{new Date(run.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detailLoading && !selectedRun ? <div className="empty-state">Loading benchmark detail…</div> : null}
    </div>
  );
}
