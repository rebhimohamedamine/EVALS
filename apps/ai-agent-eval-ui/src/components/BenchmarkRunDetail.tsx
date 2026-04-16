import { useMemo, useState } from 'react';
import type { BenchmarkMeta, BenchmarkRun, DatasetExample, EvalResult } from '../api';

type Props = {
  run: BenchmarkRun;
  results: EvalResult[];
  benchmarkMeta: BenchmarkMeta;
  examples: DatasetExample[];
  onBack: () => void;
};

function pct(value: number): string {
  return `${Math.round((Number.isFinite(value) ? value : 0) * 100)}%`;
}

function avg(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function scoreForResult(result: EvalResult): number {
  return avg(result.metrics.map((metric) => metric.score));
}

function metricPass(result: EvalResult): boolean {
  return result.metrics.length > 0 && result.metrics.every((metric) => metric.passed);
}

function extractSqlFromAgentOutput(output: string): string {
  if (!output) return '';
  const fenced = /```(?:sql)?\s*([\s\S]*?)\s*```/i.exec(output);
  if (fenced?.[1]) return fenced[1].trim();
  const selectIndex = output.toUpperCase().indexOf('SELECT');
  if (selectIndex >= 0) return output.slice(selectIndex).trim();
  return output.trim();
}

function diffLines(a: string, b: string): Array<{ left: string; right: string; status: 'same' | 'changed' }> {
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

export default function BenchmarkRunDetail({
  run,
  results,
  benchmarkMeta,
  examples,
  onBack,
}: Props) {
  const [selectedExampleId, setSelectedExampleId] = useState<string | null>(null);
  const [difficultyFilter, setDifficultyFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dbFilter, setDbFilter] = useState('all');

  const examplesById = useMemo(
    () => new Map(examples.map((example) => [example.id, example])),
    [examples],
  );

  const enrichedResults = useMemo(
    () =>
      results.map((result) => ({
        example: examplesById.get(result.exampleId),
        ...result,
        score: scoreForResult(result),
        passed: metricPass(result),
        difficulty: examplesById.get(result.exampleId)?.metadata?.birdDifficulty ?? 'unknown',
        dbId: examplesById.get(result.exampleId)?.metadata?.birdDbId ?? 'unknown',
        question: examplesById.get(result.exampleId)?.metadata?.birdQuestion ?? examplesById.get(result.exampleId)?.input ?? '',
        goldenSql: examplesById.get(result.exampleId)?.metadata?.birdGoldenSql ?? examplesById.get(result.exampleId)?.goldenOutput ?? '',
        extractedSql: extractSqlFromAgentOutput(result.agentOutput),
      })),
    [examplesById, results],
  );

  const dbOptions = useMemo(
    () => Array.from(new Set(enrichedResults.map((result) => result.dbId))).sort(),
    [enrichedResults],
  );

  const filteredResults = useMemo(
    () =>
      enrichedResults.filter((result) => {
        if (difficultyFilter !== 'all' && result.difficulty !== difficultyFilter) return false;
        if (statusFilter === 'pass' && !result.passed) return false;
        if (statusFilter === 'fail' && result.passed) return false;
        if (dbFilter !== 'all' && result.dbId !== dbFilter) return false;
        return true;
      }),
    [dbFilter, difficultyFilter, enrichedResults, statusFilter],
  );

  const difficultyBreakdown = useMemo(() => {
    const groups = {
      simple: enrichedResults.filter((result) => result.difficulty === 'simple'),
      moderate: enrichedResults.filter((result) => result.difficulty === 'moderate'),
      challenging: enrichedResults.filter((result) => result.difficulty === 'challenging'),
    };
    return Object.fromEntries(
      Object.entries(groups).map(([key, group]) => [
        key,
        {
          total: group.length,
          passed: group.filter((result) => result.passed).length,
          avgScore: avg(group.map((result) => result.score)),
        },
      ]),
    ) as Record<string, { total: number; passed: number; avgScore: number }>;
  }, [enrichedResults]);

  const selected = filteredResults.find((result) => result.exampleId === selectedExampleId)
    ?? enrichedResults.find((result) => result.exampleId === selectedExampleId)
    ?? null;

  const diff = selected
    ? diffLines(selected.extractedSql || '', selected.goldenSql || '')
    : [];

  return (
    <div className="workspace-section">
      <div className="section-toolbar" style={{ marginBottom: 12 }}>
        <button className="btn btn-ghost" onClick={onBack}>Back</button>
        <div className="mono">{run.id}</div>
      </div>

      <div className="page-header" style={{ marginBottom: 12 }}>
        <div className="page-title">BIRD Benchmark</div>
        <div className="page-subtitle">
          Split {benchmarkMeta.split} · {benchmarkMeta.exampleCount} examples · avg score {pct(avg(enrichedResults.map((result) => result.score)))}
        </div>
      </div>

      <div className="stats-grid" style={{ marginBottom: 12 }}>
        {(['simple', 'moderate', 'challenging'] as const).map((difficulty) => {
          const card = difficultyBreakdown[difficulty];
          return (
            <div key={difficulty} className="stat-card">
              <div className="stat-value">{card.total ? pct(card.avgScore) : '—'}</div>
              <div className="stat-label">
                {difficulty} · {card.passed}/{card.total}
              </div>
            </div>
          );
        })}
      </div>

      <div className="filter-bar" style={{ marginBottom: 12 }}>
        <div className="filter-group">
          <div className="filter-field">
            <label>Difficulty</label>
            <select value={difficultyFilter} onChange={(e) => setDifficultyFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="simple">Simple</option>
              <option value="moderate">Moderate</option>
              <option value="challenging">Challenging</option>
            </select>
          </div>
          <div className="filter-field">
            <label>Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="pass">Pass</option>
              <option value="fail">Fail</option>
            </select>
          </div>
          <div className="filter-field">
            <label>Database</label>
            <select value={dbFilter} onChange={(e) => setDbFilter(e.target.value)}>
              <option value="all">All</option>
              {dbOptions.map((dbId) => <option key={dbId} value={dbId}>{dbId}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="eval-results-table-wrap">
        <table className="eval-results-table">
          <thead>
            <tr>
              <th>Database</th>
              <th>Difficulty</th>
              <th>Question</th>
              <th>Score</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredResults.map((result) => (
              <tr
                key={result.exampleId}
                onClick={() => setSelectedExampleId(result.exampleId)}
                className={selected?.exampleId === result.exampleId ? 'row-selected' : ''}
                style={{ cursor: 'pointer' }}
              >
                <td>{result.dbId}</td>
                <td>{result.difficulty}</td>
                <td title={result.question}>{result.question || result.exampleId}</td>
                <td>{pct(result.score)}</td>
                <td>{result.passed ? 'PASS' : 'FAIL'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected ? (
        <div style={{ marginTop: 16, display: 'grid', gap: 12 }}>
          <div className="page-header" style={{ marginBottom: 0 }}>
            <div className="page-title" style={{ fontSize: 16 }}>SQL Diff</div>
            <div className="page-subtitle">{selected.dbId} · {selected.difficulty}</div>
          </div>
          <div className="ep-diff-section">
            <div className="ep-diff-header">Agent SQL vs Golden SQL</div>
            <div className="ep-diff-cols">
              <div style={{ borderRight: '1px solid var(--border)' }}>
                <div className="ep-diff-header">Agent SQL</div>
                <pre style={{ margin: 0, padding: 12, fontSize: 11, whiteSpace: 'pre-wrap' }}>{selected.extractedSql || selected.agentOutput}</pre>
              </div>
              <div>
                <div className="ep-diff-header">Golden SQL</div>
                <pre style={{ margin: 0, padding: 12, fontSize: 11, whiteSpace: 'pre-wrap' }}>{selected.goldenSql}</pre>
              </div>
            </div>
          </div>

          <div className="eval-results-table-wrap">
            <table className="eval-results-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Golden</th>
                </tr>
              </thead>
              <tbody>
                {diff.map((row, index) => (
                  <tr key={`${index}-${row.left}-${row.right}`} style={row.status === 'changed' ? { background: 'var(--bg-hover)' } : undefined}>
                    <td style={{ fontFamily: 'var(--mono)', whiteSpace: 'pre-wrap' }}>{row.left || ' '}</td>
                    <td style={{ fontFamily: 'var(--mono)', whiteSpace: 'pre-wrap' }}>{row.right || ' '}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
