import React, { useState, useEffect, useMemo } from 'react';
import { compareVersions, listDatasets, listRunsForDataset } from '../api';
import type { VersionComparisonResult, CaseDiff, EvalDataset, EvalRun } from '../api';
import { AreaChart, DonutChart, VerticalBarChart, PALETTE } from './charts';

type ParsedImpactOutput = {
  text: string;
  telemetry?: { in?: number; out?: number; ms?: number };
  taskId?: string;
  scenario?: string;
  sizeBucket?: string;
  rowCount?: number;
  promptTokens?: number;
  latencyMs?: number;
  outputTokens?: number;
};

// ─── Component ────────────────────────────────────────────────────────────────

type Props = {
  /** Pre-filled from DatasetsPage "Compare" button */
  initialDataset?: string;
  initialVersionA?: string;
  initialVersionB?: string;
  embedded?: boolean;
};

export default function ComparePage({
  initialDataset = '',
  initialVersionA = '',
  initialVersionB = '',
  embedded = false,
}: Props) {
  const [dataset, setDataset] = useState(initialDataset);
  const [versionA, setVersionA] = useState(initialVersionA);
  const [versionB, setVersionB] = useState(initialVersionB);
  const [result, setResult] = useState<VersionComparisonResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedCase, setExpandedCase] = useState<string | null>(null);

  const [datasets, setDatasets] = useState<EvalDataset[]>([]);
  const [runs, setRuns] = useState<EvalRun[]>([]);
  const [loadingMetadata, setLoadingMetadata] = useState(false);

  // Sync state when parent passes new initial values (e.g. navigating from runner URL or Datasets page)
  useEffect(() => {
    if (initialDataset) setDataset(initialDataset);
    if (initialVersionA) setVersionA(initialVersionA);
    if (initialVersionB) setVersionB(initialVersionB);
  }, [initialDataset, initialVersionA, initialVersionB]);

  // Fetch all datasets on mount
  useEffect(() => {
    async function init() {
      setLoadingMetadata(true);
      try {
        const { datasets: ds } = await listDatasets();
        setDatasets(ds);
      } catch (err) {
        console.error('Failed to list datasets:', err);
      } finally {
        setLoadingMetadata(false);
      }
    }
    void init();
  }, []);

  // Fetch runs when dataset changes — works even before datasets list arrives
  useEffect(() => {
    if (!dataset) { setRuns([]); return; }
    async function fetchRuns() {
      try {
        // Try matching from the already-loaded list first; fall back to fetching all
        const knownDs = datasets.find((d) => d.name === dataset);
        if (knownDs) {
          const { runs: r } = await listRunsForDataset(knownDs.id);
          setRuns(r);
        } else {
          // datasets list may not have arrived yet — fetch the list now
          const { datasets: freshDs } = await listDatasets();
          setDatasets(freshDs);
          const ds = freshDs.find((d) => d.name === dataset);
          if (ds) {
            const { runs: r } = await listRunsForDataset(ds.id);
            setRuns(r);
          }
        }
      } catch (err) {
        console.error('Failed to list runs:', err);
      }
    }
    void fetchRuns();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset]);

  // Unique version tags from runs
  const availableVersions = Array.from(new Set(runs.map(r => r.agentVersion))).sort();

  const metricSummary = useMemo(() => {
    if (!result) return [];

    const metricMap = new Map<
      string,
      {
        name: string;
        scoresA: number[];
        scoresB: number[];
        passesA: number[];
        passesB: number[];
      }
    >();

    for (const row of result.cases) {
      const mapA = new Map(row.metricsA.map((m) => [m.metric, m]));
      const mapB = new Map(row.metricsB.map((m) => [m.metric, m]));
      const names = new Set([...mapA.keys(), ...mapB.keys()]);

      for (const name of names) {
        const metric = metricMap.get(name) ?? {
          name,
          scoresA: [],
          scoresB: [],
          passesA: [],
          passesB: [],
        };
        const a = mapA.get(name);
        const b = mapB.get(name);
        metric.scoresA.push(a?.score ?? 0);
        metric.scoresB.push(b?.score ?? 0);
        metric.passesA.push(a?.passed ? 1 : 0);
        metric.passesB.push(b?.passed ? 1 : 0);
        metricMap.set(name, metric);
      }
    }

    return [...metricMap.values()]
      .map((metric) => {
        const avgA = avg(metric.scoresA);
        const avgB = avg(metric.scoresB);
        const passRateA = avg(metric.passesA);
        const passRateB = avg(metric.passesB);
        return {
          ...metric,
          avgA,
          avgB,
          delta: avgB - avgA,
          passRateA,
          passRateB,
        };
      })
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  }, [result]);

  const statusSlices = useMemo(() => {
    if (!result) return [];
    return [
      { label: 'Improved', value: result.summary.improved, color: PALETTE[0]! },
      { label: 'Unchanged', value: result.summary.unchanged, color: '#9ca3af' },
      { label: 'Regressed', value: result.summary.regressed, color: '#dc2626' },
    ];
  }, [result]);

  const scoreTrendPoints = useMemo(() => {
    if (!result) return [];
    return [
      { label: shortVersion(result.versionA.agentVersion), values: [result.summary.avgScoreA] },
      { label: shortVersion(result.versionB.agentVersion), values: [result.summary.avgScoreB] },
    ];
  }, [result]);

  const passTrendPoints = useMemo(() => {
    if (!result) return [];
    const passRateA = avg(result.cases.map((c) => (c.scoreA >= 0.8 ? 1 : 0)));
    const passRateB = avg(result.cases.map((c) => (c.scoreB >= 0.8 ? 1 : 0)));
    return [
      { label: shortVersion(result.versionA.agentVersion), values: [passRateA] },
      { label: shortVersion(result.versionB.agentVersion), values: [passRateB] },
    ];
  }, [result]);

  const topMetricBars = useMemo(
    () =>
      metricSummary.slice(0, 8).map((metric) => ({
        label: metricLabel(metric.name),
        value: Math.round(Math.abs(metric.delta) * 100),
      })),
    [metricSummary],
  );

  const regressions = useMemo(
    () =>
      (result?.cases ?? [])
        .filter((c) => c.delta < 0)
        .slice(0, 8)
        .map((c) => ({
          label: c.caseId ?? c.exampleId.slice(0, 8),
          value: Math.round(Math.abs(c.delta) * 100),
        })),
    [result],
  );

  const improvements = useMemo(
    () =>
      (result?.cases ?? [])
        .filter((c) => c.delta > 0)
        .slice(-8)
        .reverse()
        .map((c) => ({
          label: c.caseId ?? c.exampleId.slice(0, 8),
          value: Math.round(Math.abs(c.delta) * 100),
        })),
    [result],
  );

  const structuredImpact = useMemo(() => {
    if (!result) return null;

    const rows = result.cases.map((c) => {
      const outA = parseAgentOutput(c.agentOutputA);
      const outB = parseAgentOutput(c.agentOutputB);
      const scenario = outB.scenario ?? outA.scenario ?? c.caseId ?? c.exampleId;
      const sizeBucket = outB.sizeBucket ?? outA.sizeBucket ?? 'unknown';
      return {
        id: c.exampleId,
        scenario,
        sizeBucket,
        promptTokensA: outA.promptTokens ?? outA.telemetry?.in ?? null,
        promptTokensB: outB.promptTokens ?? outB.telemetry?.in ?? null,
        outputTokensA: outA.outputTokens ?? outA.telemetry?.out ?? null,
        outputTokensB: outB.outputTokens ?? outB.telemetry?.out ?? null,
        latencyA: outA.latencyMs ?? outA.telemetry?.ms ?? null,
        latencyB: outB.latencyMs ?? outB.telemetry?.ms ?? null,
        qualityA: c.scoreA,
        qualityB: c.scoreB,
      };
    });

    const metricSummaryFor = (
      pickA: (row: (typeof rows)[number]) => number | null,
      pickB: (row: (typeof rows)[number]) => number | null,
      lowerIsBetter = true,
    ) => {
      const beforeVals = rows.map(pickA).filter(isNumber);
      const afterVals = rows.map(pickB).filter(isNumber);
      if (!beforeVals.length && !afterVals.length) return null;
      const before = beforeVals.length ? avg(beforeVals) : null;
      const after = afterVals.length ? avg(afterVals) : null;
      const delta =
        before === null || after === null ? null : after - before;
      return {
        before,
        after,
        delta,
        improved:
          delta === null ? null : lowerIsBetter ? delta < 0 : delta >= 0,
      };
    };

    const bySizeBucket = ['small', 'medium', 'large', 'unknown']
      .map((bucket) => {
        const bucketRows = rows.filter((row) => row.sizeBucket === bucket);
        if (!bucketRows.length) return null;
        return {
          key: bucket,
          promptDelta: avgDelta(
            bucketRows.map((row) => row.promptTokensA),
            bucketRows.map((row) => row.promptTokensB),
          ),
          outputDelta: avgDelta(
            bucketRows.map((row) => row.outputTokensA),
            bucketRows.map((row) => row.outputTokensB),
          ),
          latencyDelta: avgDelta(
            bucketRows.map((row) => row.latencyA),
            bucketRows.map((row) => row.latencyB),
          ),
          qualityDelta: avgDelta(
            bucketRows.map((row) => row.qualityA),
            bucketRows.map((row) => row.qualityB),
          ),
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => !!entry);

    return {
      rows,
      prompt: metricSummaryFor((row) => row.promptTokensA, (row) => row.promptTokensB, true),
      output: metricSummaryFor((row) => row.outputTokensA, (row) => row.outputTokensB, true),
      latency: metricSummaryFor((row) => row.latencyA, (row) => row.latencyB, true),
      quality: metricSummaryFor((row) => row.qualityA, (row) => row.qualityB, false),
      bySizeBucket,
    };
  }, [result]);

  const impactTrendPoints = useMemo(() => {
    if (!result || !structuredImpact) return null;
    const build = (metric: typeof structuredImpact.prompt) =>
      metric?.before !== null && metric?.before !== undefined && metric?.after !== null && metric?.after !== undefined
        ? [
            { label: shortVersion(result.versionA.agentVersion), values: [metric.before] },
            { label: shortVersion(result.versionB.agentVersion), values: [metric.after] },
          ]
        : [];
    return {
      prompt: build(structuredImpact.prompt),
      output: build(structuredImpact.output),
      latency: build(structuredImpact.latency),
      quality: build(structuredImpact.quality),
    };
  }, [result, structuredImpact]);

  const impactBars = useMemo(() => {
    if (!structuredImpact) return null;
    return {
      prompt: structuredImpact.bySizeBucket.map((entry) => ({
        label: entry.key,
        value: Math.abs(entry.promptDelta ?? 0),
      })),
      output: structuredImpact.bySizeBucket
        .filter((entry) => entry.outputDelta !== null)
        .map((entry) => ({
          label: entry.key,
          value: Math.abs(entry.outputDelta ?? 0),
        })),
      latency: structuredImpact.bySizeBucket.map((entry) => ({
        label: entry.key,
        value: Math.abs(entry.latencyDelta ?? 0),
      })),
      quality: structuredImpact.bySizeBucket.map((entry) => ({
        label: entry.key,
        value: Math.abs((entry.qualityDelta ?? 0) * 100),
      })),
    };
  }, [structuredImpact]);

  // Auto-run when pre-filled params are present (fires whenever they change, e.g. on re-navigation)
  useEffect(() => {
    if (initialDataset && initialVersionA && initialVersionB) {
      void runCompare(initialDataset, initialVersionA, initialVersionB);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDataset, initialVersionA, initialVersionB]);

  async function runCompare(ds = dataset, vA = versionA, vB = versionB) {
    if (!ds || !vA || !vB) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const data = await compareVersions(ds, vA, vB);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }


  return (
    <div className={`compare-page${embedded ? ' embedded' : ''}`} style={{ maxWidth: 1100, margin: '0 auto' }}>
      {/* Header */}
      {!embedded ? (
        <div className="page-header">
          <div className="page-title">Version Comparison</div>
          <div className="page-subtitle">Compare eval scores, latency, and regressions between two agent versions</div>
        </div>
      ) : null}

      {/* Query Form */}
      <div className="compare-form" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 24, alignItems: 'flex-end' }}>
        <div className="filter-field">
          <label>Dataset</label>
          <select
            value={dataset}
            onChange={(e) => {
              setDataset(e.target.value);
              setVersionA('');
              setVersionB('');
            }}
            disabled={loadingMetadata}
            style={{ minWidth: 220, padding: '8px', borderRadius: '4px', border: '1px solid var(--border)' }}
          >
            <option value="">Select a dataset...</option>
            {datasets.map(ds => (
              <option key={ds.id} value={ds.name}>{ds.name}</option>
            ))}
          </select>
        </div>
        <div className="filter-field">
          <label>Version A (baseline)</label>
          <select
            value={versionA}
            onChange={(e) => setVersionA(e.target.value)}
            disabled={!dataset || (runs.length === 0 && !versionA)}
            style={{ minWidth: 180, padding: '8px', borderRadius: '4px', border: '1px solid var(--border)' }}
          >
            <option value="">Select version...</option>
            {/* Always include the current value even if runs haven't loaded yet */}
            {versionA && !availableVersions.includes(versionA) && (
              <option value={versionA}>{versionA}</option>
            )}
            {availableVersions.map(v => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        </div>
        <div className="filter-field">
          <label>Version B (current)</label>
          <select
            value={versionB}
            onChange={(e) => setVersionB(e.target.value)}
            disabled={!dataset || (runs.length === 0 && !versionB)}
            style={{ minWidth: 180, padding: '8px', borderRadius: '4px', border: '1px solid var(--border)' }}
          >
            <option value="">Select version...</option>
            {/* Always include the current value even if runs haven't loaded yet */}
            {versionB && !availableVersions.includes(versionB) && (
              <option value={versionB}>{versionB}</option>
            )}
            {availableVersions.map(v => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        </div>
        <button
          className="btn"
          onClick={() => runCompare()}
          disabled={loading || !dataset || !versionA || !versionB}
        >
          {loading ? 'Comparing…' : 'Compare'}
        </button>
      </div>

      {error && (
        <div className="empty-state" style={{ color: 'var(--red)', marginBottom: 16 }}>
          {error}
        </div>
      )}

      {result && (
        <>
          <div className="page-header" style={{ marginBottom: 14 }}>
            <div className="page-title">Progressive Comparison</div>
            <div className="page-subtitle">
              Start with overall movement, then drill into metric deltas, then inspect the individual cases.
            </div>
          </div>

          <div style={{ fontSize: 12, color: 'var(--text-muted, #6b7280)', marginBottom: 16 }}>
            <strong>Dataset:</strong> {result.dataset.name} &nbsp;·&nbsp;
            <strong>A run:</strong> {result.versionA.runId} &nbsp;·&nbsp;
            <strong>B run:</strong> {result.versionB.runId}
          </div>

          <div className="stats-grid" style={{ marginBottom: 24 }}>
            <div className="stat-card">
              <div className="stat-value">{pct(result.summary.avgScoreA)}</div>
              <div className="stat-label">Before Avg Score</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{pct(result.summary.avgScoreB)}</div>
              <div className="stat-label">After Avg Score</div>
            </div>
            <div className="stat-card">
              <div className="stat-value" style={{ color: deltaColor(result.summary.avgDelta) }}>
                {result.summary.avgDelta >= 0 ? '+' : ''}{pct(result.summary.avgDelta)}
              </div>
              <div className="stat-label">Average Delta</div>
            </div>
            <div className="stat-card">
              <div className="stat-value" style={{ color: 'var(--green, #22c55e)' }}>{result.summary.improved}</div>
              <div className="stat-label">Improved Cases</div>
            </div>
            <div className="stat-card">
              <div className="stat-value" style={{ color: 'var(--red, #ef4444)' }}>{result.summary.regressed}</div>
              <div className="stat-label">Regressed Cases</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{result.cases.length}</div>
              <div className="stat-label">Compared Cases</div>
            </div>
          </div>

          {structuredImpact && (
            <>
              <div className="page-header" style={{ marginBottom: 14 }}>
                <div className="page-title">Impact Metrics</div>
                <div className="page-subtitle">
                  Before/after prompt cost, latency, and quality from the captured structured outputs.
                </div>
              </div>

              <div className="stats-grid" style={{ marginBottom: 24 }}>
                <ImpactStatCard
                  label="Prompt/Input Tokens"
                  metric={structuredImpact.prompt}
                  formatter={(value) => `${Math.round(value)}`}
                />
                <ImpactStatCard
                  label="Output Tokens"
                  metric={structuredImpact.output}
                  formatter={(value) => `${Math.round(value)}`}
                  unavailableLabel="Not captured"
                />
                <ImpactStatCard
                  label="Latency"
                  metric={structuredImpact.latency}
                  formatter={(value) => `${Math.round(value)}ms`}
                />
                <ImpactStatCard
                  label="Quality"
                  metric={structuredImpact.quality}
                  formatter={(value) => pct(value)}
                />
              </div>

              <div className="dash-grid" style={{ marginBottom: 24 }}>
                <ImpactChartSection
                  title="Prompt/Input Token Shift"
                  trendPoints={impactTrendPoints?.prompt ?? []}
                  barData={impactBars?.prompt ?? []}
                  color={PALETTE[1]!}
                  formatY={(v) => `${Math.round(v)}`}
                  formatBarValue={(v) => `${Math.round(v)}`}
                />
                <ImpactChartSection
                  title="Output Token Shift"
                  trendPoints={impactTrendPoints?.output ?? []}
                  barData={impactBars?.output ?? []}
                  color={PALETTE[2]!}
                  formatY={(v) => `${Math.round(v)}`}
                  formatBarValue={(v) => `${Math.round(v)}`}
                  emptyMessage="Output tokens are not captured for these runs yet."
                />
                <ImpactChartSection
                  title="Latency Shift"
                  trendPoints={impactTrendPoints?.latency ?? []}
                  barData={impactBars?.latency ?? []}
                  color={PALETTE[0]!}
                  formatY={(v) => `${Math.round(v)}ms`}
                  formatBarValue={(v) => `${Math.round(v)}ms`}
                />
                <ImpactChartSection
                  title="Quality Shift"
                  trendPoints={impactTrendPoints?.quality ?? []}
                  barData={impactBars?.quality ?? []}
                  color={PALETTE[3]!}
                  formatY={(v) => pct(v)}
                  formatBarValue={(v) => `${Math.round(v)} pts`}
                />
              </div>
            </>
          )}

          <div className="dash-grid" style={{ marginBottom: 24 }}>
            <section className="dash-section">
              <div className="dash-section-header">
                <div className="dash-section-title">Change Mix</div>
              </div>
              <DonutChart slices={statusSlices} size={180} />
            </section>
            <section className="dash-section">
              <div className="dash-section-header">
                <div className="dash-section-title">Average Score Shift</div>
              </div>
              <AreaChart
                points={scoreTrendPoints}
                series={[{ label: 'Avg Score', color: PALETTE[1]!, fillOpacity: 0.14 }]}
                height={180}
                formatY={(v) => pct(v)}
              />
            </section>
            <section className="dash-section">
              <div className="dash-section-header">
                <div className="dash-section-title">Pass Rate Shift</div>
              </div>
              <AreaChart
                points={passTrendPoints}
                series={[{ label: 'Pass Rate', color: PALETTE[0]!, fillOpacity: 0.14 }]}
                height={180}
                formatY={(v) => pct(v)}
              />
            </section>
          </div>

          <div className="dash-grid" style={{ marginBottom: 24 }}>
            <section className="dash-section">
              <div className="dash-section-header">
                <div className="dash-section-title">Largest Metric Movement</div>
              </div>
              <VerticalBarChart
                data={topMetricBars}
                color={PALETTE[1]!}
                height={220}
                formatValue={(v) => `${Math.round(v)} pts`}
              />
            </section>
            <section className="dash-section">
              <div className="dash-section-header">
                <div className="dash-section-title">Top Regressions</div>
              </div>
              <VerticalBarChart
                data={regressions}
                color="#dc2626"
                height={220}
                formatValue={(v) => `${Math.round(v)} pts`}
              />
            </section>
            <section className="dash-section">
              <div className="dash-section-header">
                <div className="dash-section-title">Top Improvements</div>
              </div>
              <VerticalBarChart
                data={improvements}
                color={PALETTE[0]!}
                height={220}
                formatValue={(v) => `${Math.round(v)} pts`}
              />
            </section>
          </div>

          <section className="dash-section" style={{ marginBottom: 24 }}>
            <div className="dash-section-header">
              <div className="dash-section-title">Metric Breakdown</div>
            </div>
            <div className="eval-results-table-wrap">
              <table className="eval-results-table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>{shortVersion(result.versionA.agentVersion)}</th>
                    <th>{shortVersion(result.versionB.agentVersion)}</th>
                    <th>Delta</th>
                    <th>Pass A</th>
                    <th>Pass B</th>
                  </tr>
                </thead>
                <tbody>
                  {metricSummary.map((metric) => (
                    <tr key={metric.name}>
                      <td>{metricLabel(metric.name)}</td>
                      <td>{pct(metric.avgA)}</td>
                      <td>{pct(metric.avgB)}</td>
                      <td style={{ color: deltaColor(metric.delta), fontWeight: 600 }}>
                        {metric.delta >= 0 ? '+' : ''}{pct(metric.delta)}
                      </td>
                      <td>{pct(metric.passRateA)}</td>
                      <td>{pct(metric.passRateB)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="dash-section">
            <div className="dash-section-header">
              <div className="dash-section-title">Case Drilldown</div>
            </div>
            <table className="compare-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border, #e5e7eb)' }}>
                  <th style={{ padding: '8px 12px' }}>Case</th>
                  <th style={{ padding: '8px 12px', textAlign: 'center' }}>{shortVersion(result.versionA.agentVersion)}</th>
                  <th style={{ padding: '8px 12px', textAlign: 'center' }}>{shortVersion(result.versionB.agentVersion)}</th>
                  <th style={{ padding: '8px 12px', textAlign: 'center' }}>Δ Score</th>
                  <th style={{ padding: '8px 12px', textAlign: 'center' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {result.cases.map((c) => (
                  <React.Fragment key={c.exampleId}>
                    <tr
                      style={{
                        borderBottom: '1px solid var(--border, #e5e7eb)',
                        cursor: 'pointer',
                        background: expandedCase === c.exampleId ? 'var(--surface-hover, rgba(0,0,0,0.04))' : undefined,
                      }}
                      onClick={() => setExpandedCase(expandedCase === c.exampleId ? null : c.exampleId)}
                    >
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.caseId ?? c.exampleId.slice(0, 12) + '…'}
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>{pct(c.scoreA)}</td>
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>{pct(c.scoreB)}</td>
                      <td style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 600, color: deltaColor(c.delta) }}>
                        {c.delta >= 0 ? '+' : ''}{pct(c.delta)}
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                        <StatusBadge status={c.status} />
                      </td>
                    </tr>
                    {expandedCase === c.exampleId && (
                      <tr style={{ borderBottom: '1px solid var(--border, #e5e7eb)' }}>
                        <td colSpan={5} style={{ padding: '12px 24px', background: 'var(--surface-hover, rgba(0,0,0,0.03))' }}>
                          <CaseDetail diff={c} vA={result.versionA.agentVersion} vB={result.versionB.agentVersion} />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      {!result && !loading && !error && (
        <div className="empty-state">Enter a dataset name and two version tags, then click Compare.</div>
      )}
    </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: CaseDiff['status'] }) {
  const config: Record<CaseDiff['status'], { label: string; color: string; bg: string }> = {
    improved: { label: '↑ Improved', color: '#15803d', bg: '#dcfce7' },
    regressed: { label: '↓ Regressed', color: '#dc2626', bg: '#fee2e2' },
    unchanged: { label: '— Unchanged', color: '#6b7280', bg: '#f3f4f6' },
  };
  const { label, color, bg } = config[status];
  return (
    <span style={{ padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: bg, color }}>
      {label}
    </span>
  );
}

function CaseDetail({ diff, vA, vB }: { diff: CaseDiff; vA: string; vB: string }) {
  const outA = parseAgentOutput(diff.agentOutputA);
  const outB = parseAgentOutput(diff.agentOutputB);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
      <div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>{vA} metrics</div>
        <MetricList metrics={diff.metricsA} />
      </div>
      <div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>{vB} metrics</div>
        <MetricList metrics={diff.metricsB} />
      </div>
      {diff.input && (
        <div style={{ gridColumn: '1 / -1' }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Input</div>
          <div style={{ fontFamily: 'monospace', fontSize: 12, background: 'var(--surface, #f9fafb)', padding: 8, borderRadius: 4 }}>
            {diff.input}
          </div>
        </div>
      )}
      {diff.goldenOutput && (
        <div style={{ gridColumn: '1 / -1' }}>
          <div style={{ fontWeight: 600, marginBottom: 4, marginTop: 8 }}>Output Comparison</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 4 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280' }}>{vA} Output</div>
                {outA.telemetry && (
                  <div style={{ fontSize: 10, color: '#9ca3af' }}>{outA.telemetry.in} in · {outA.telemetry.out} out · {outA.telemetry.ms}ms</div>
                )}
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: 12, background: outA.text === diff.goldenOutput ? '#ecfdf5' : 'var(--surface, #f9fafb)', border: outA.text === diff.goldenOutput ? '1px solid #a7f3d0' : '1px solid var(--border, #e5e7eb)', padding: 8, borderRadius: 4, whiteSpace: 'pre-wrap', wordBreak: 'break-word', height: '100%' }}>
                {outA.text || <span style={{ color: '#9ca3af', fontStyle: 'italic' }}>No output</span>}
              </div>
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 4 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280' }}>{vB} Output</div>
                {outB.telemetry && (
                  <div style={{ fontSize: 10, color: '#9ca3af' }}>{outB.telemetry.in} in · {outB.telemetry.out} out · {outB.telemetry.ms}ms</div>
                )}
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: 12, background: outB.text === diff.goldenOutput ? '#ecfdf5' : 'var(--surface, #f9fafb)', border: outB.text === diff.goldenOutput ? '1px solid #a7f3d0' : '1px solid var(--border, #e5e7eb)', padding: 8, borderRadius: 4, whiteSpace: 'pre-wrap', wordBreak: 'break-word', height: '100%' }}>
                {outB.text || <span style={{ color: '#9ca3af', fontStyle: 'italic' }}>No output</span>}
              </div>
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#ca8a04', marginBottom: 4 }}>Golden (Expected) Output</div>
            <div style={{ fontFamily: 'monospace', fontSize: 12, background: '#fefce8', border: '1px solid #fef08a', padding: 8, borderRadius: 4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {diff.goldenOutput}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ImpactStatCard({
  label,
  metric,
  formatter,
  unavailableLabel = 'Unavailable',
}: {
  label: string;
  metric: { before: number | null; after: number | null; delta: number | null; improved: boolean | null } | null;
  formatter: (value: number) => string;
  unavailableLabel?: string;
}) {
  if (!metric || metric.before === null || metric.after === null || metric.delta === null) {
    return (
      <div className="stat-card">
        <div className="stat-value" style={{ fontSize: 20 }}>{unavailableLabel}</div>
        <div className="stat-label">{label}</div>
      </div>
    );
  }

  return (
    <div className="stat-card">
      <div className="stat-value">
        {formatter(metric.before)} → {formatter(metric.after)}
      </div>
      <div
        className="stat-label"
        style={{ color: metric.improved === null ? undefined : metric.improved ? '#15803d' : '#dc2626' }}
      >
        {label} ({metric.delta >= 0 ? '+' : ''}{formatter(metric.delta)})
      </div>
    </div>
  );
}

function ImpactChartSection({
  title,
  trendPoints,
  barData,
  color,
  formatY,
  formatBarValue,
  emptyMessage = 'No captured metric data.',
}: {
  title: string;
  trendPoints: Array<{ label: string; values: number[] }>;
  barData: Array<{ label: string; value: number }>;
  color: string;
  formatY: (value: number) => string;
  formatBarValue: (value: number) => string;
  emptyMessage?: string;
}) {
  const hasTrend = trendPoints.length > 0;
  const hasBars = barData.length > 0 && barData.some((entry) => entry.value > 0);

  return (
    <section className="dash-section">
      <div className="dash-section-header">
        <div className="dash-section-title">{title}</div>
      </div>
      {hasTrend ? (
        <>
          <AreaChart
            points={trendPoints}
            series={[{ label: title, color, fillOpacity: 0.14 }]}
            height={180}
            formatY={formatY}
          />
          {hasBars ? (
            <VerticalBarChart
              data={barData}
              color={color}
              height={180}
              formatValue={formatBarValue}
            />
          ) : (
            <div className="dash-no-data" style={{ marginTop: 8 }}>{emptyMessage}</div>
          )}
        </>
      ) : (
        <div className="dash-no-data">{emptyMessage}</div>
      )}
    </section>
  );
}

function MetricList({ metrics }: { metrics: Array<{ metric?: string; name?: string; category: string; score: number; passed: boolean }> }) {
  if (!metrics.length) return <div style={{ color: '#9ca3af', fontSize: 12 }}>No metrics</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {metrics.map((m, i) => {
        const name = (m as { name?: string }).name ?? (m as { metric?: string }).metric ?? '?';
        return (
          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
            <span style={{ color: '#374151' }}>{name}</span>
            <span style={{ fontWeight: 600, color: m.passed ? '#15803d' : '#dc2626' }}>
              {pct(m.score)} {m.passed ? '✓' : '✗'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseAgentOutput(output: string | null) {
  if (!output) return { text: '' };
  try {
    const parsed = JSON.parse(output);
    if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string' && 'inputTokens' in parsed) {
      return { 
        text: parsed.text, 
        telemetry: { in: parsed.inputTokens, out: parsed.outputTokens, ms: parsed.latencyMs } 
      };
    }
    if (parsed && typeof parsed === 'object') {
      const candidate = parsed as Record<string, unknown>;
      return {
        text: typeof candidate.text === 'string' ? candidate.text : output,
        telemetry:
          typeof candidate.inputTokens === 'number' ||
          typeof candidate.outputTokens === 'number' ||
          typeof candidate.latencyMs === 'number'
            ? {
                in: typeof candidate.inputTokens === 'number' ? candidate.inputTokens : undefined,
                out: typeof candidate.outputTokens === 'number' ? candidate.outputTokens : undefined,
                ms: typeof candidate.latencyMs === 'number' ? candidate.latencyMs : undefined,
              }
            : undefined,
        taskId: typeof candidate.taskId === 'string' ? candidate.taskId : undefined,
        scenario: typeof candidate.scenario === 'string' ? candidate.scenario : undefined,
        sizeBucket: typeof candidate.sizeBucket === 'string' ? candidate.sizeBucket : undefined,
        rowCount: typeof candidate.rowCount === 'number' ? candidate.rowCount : undefined,
        promptTokens: typeof candidate.promptTokens === 'number' ? candidate.promptTokens : undefined,
        latencyMs: typeof candidate.latencyMs === 'number' ? candidate.latencyMs : undefined,
        outputTokens: typeof candidate.outputTokens === 'number' ? candidate.outputTokens : undefined,
      } satisfies ParsedImpactOutput;
    }
  } catch (e) {
    // not JSON, fallback
  }
  return { text: output };
}

function pct(n: number): string {
  return `${(n * 100).toFixed(0)}%`;
}

function deltaColor(delta: number): string {
  if (delta > 0.05) return '#15803d';
  if (delta < -0.05) return '#dc2626';
  return '#6b7280';
}

function avg(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function isNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function avgDelta(
  beforeValues: Array<number | null>,
  afterValues: Array<number | null>,
): number | null {
  const before = beforeValues.filter(isNumber);
  const after = afterValues.filter(isNumber);
  if (!before.length || !after.length) return null;
  return avg(after) - avg(before);
}

function shortVersion(version: string): string {
  return version.length > 20 ? `${version.slice(0, 17)}…` : version;
}

function metricLabel(metric: string): string {
  return metric
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (match) => match.toUpperCase());
}
