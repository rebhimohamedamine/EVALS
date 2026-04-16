import { useEffect, useMemo, useState } from 'react';
import {
  listConversationRunSummaries,
  listRunSummaries,
  type ConversationEvalRunSummary,
  type EvalRunSummary,
} from '../api';

const AGENTIC_METRICS = [
  'task_completion',
  'argument_correctness',
  'tool_correctness',
  'step_efficiency',
  'plan_adherence',
  'plan_quality',
] as const;

type Props = {
  projectId: string;
};

function pct(v: number): string {
  return `${Math.round((Number.isFinite(v) ? v : 0) * 100)}%`;
}

function shortId(id: string): string {
  return id.length > 10 ? `${id.slice(0, 8)}…` : id;
}

function dateLabel(value: string | null): string {
  if (!value) return '—';
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return value;
  return new Date(t).toLocaleString();
}

function avg(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function healthClass(value: number): string {
  if (value >= 0.8) return 'good';
  if (value >= 0.55) return 'warn';
  return 'bad';
}

function aggregateSingleAgentic(
  runs: EvalRunSummary[],
  key: (typeof AGENTIC_METRICS)[number],
): { score: number; pass: number } {
  const scoreValues = runs
    .map((run) => run.overallMetricAvgScores?.[key])
    .filter((v): v is number => typeof v === 'number');
  const passValues = runs
    .map((run) => run.overallMetricPassRates?.[key])
    .filter((v): v is number => typeof v === 'number');
  return { score: avg(scoreValues), pass: avg(passValues) };
}

function aggregateConversationAgentic(
  runs: ConversationEvalRunSummary[],
  key: (typeof AGENTIC_METRICS)[number],
): { score: number; pass: number } {
  const scoreValues = runs
    .map((run) => run.conversationMetricAvgScores?.[key])
    .filter((v): v is number => typeof v === 'number');
  const passValues = runs
    .map((run) => run.conversationMetricPassRates?.[key])
    .filter((v): v is number => typeof v === 'number');
  return { score: avg(scoreValues), pass: avg(passValues) };
}

export default function EvaluationOverview({ projectId }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [singleRuns, setSingleRuns] = useState<EvalRunSummary[]>([]);
  const [conversationRuns, setConversationRuns] = useState<
    ConversationEvalRunSummary[]
  >([]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    Promise.all([
      listRunSummaries(8, undefined, projectId),
      listConversationRunSummaries(8, undefined, projectId),
    ])
      .then(([single, conversation]) => {
        if (!mounted) return;
        setSingleRuns(single.summaries ?? []);
        setConversationRuns(conversation.summaries ?? []);
      })
      .catch((err: Error) => {
        if (!mounted) return;
        setError(err.message || 'Failed to load evaluation summaries');
      })
      .finally(() => {
        if (!mounted) return;
        setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [projectId]);

  const singleCompleted = useMemo(
    () => singleRuns.filter((run) => run.status === 'completed'),
    [singleRuns],
  );
  const conversationCompleted = useMemo(
    () => conversationRuns.filter((run) => run.status === 'completed'),
    [conversationRuns],
  );

  const kpis = useMemo(() => {
    return {
      singleRuns: singleCompleted.length,
      singleAvgScore: avg(singleCompleted.map((run) => run.avgScore)),
      singleAvgPassRate: avg(singleCompleted.map((run) => run.passRate)),
      conversationRuns: conversationCompleted.length,
      conversationAvgScore: avg(
        conversationCompleted.map((run) => run.avgScore),
      ),
      conversationAvgPassRate: avg(
        conversationCompleted.map((run) => run.passRate),
      ),
    };
  }, [conversationCompleted, singleCompleted]);

  const agenticRows = useMemo(
    () =>
      AGENTIC_METRICS.map((metric) => {
        const single = aggregateSingleAgentic(singleCompleted, metric);
        const conversation = aggregateConversationAgentic(
          conversationCompleted,
          metric,
        );
        return { metric, single, conversation };
      }),
    [conversationCompleted, singleCompleted],
  );

  return (
    <div className="workspace-section eval-overview" style={{ marginTop: 16 }}>
      <div className="overview-command-strip">
        <div>
          <div className="overview-kicker">Evaluation Signal</div>
          <div className="overview-title">Recent quality telemetry</div>
        </div>
        <div className="overview-chip">
          {singleCompleted.length + conversationCompleted.length} completed runs
        </div>
      </div>

      <div className="overview-kpi-grid">
        <div className="overview-kpi-card">
          <div className="overview-symbol">S</div>
          <div>
            <div className="overview-kpi-value">{kpis.singleRuns}</div>
            <div className="overview-kpi-label">Single-turn runs</div>
          </div>
        </div>
        <div className={`overview-kpi-card ${healthClass(kpis.singleAvgScore)}`}>
          <div className="overview-symbol">%</div>
          <div>
            <div className="overview-kpi-value">{pct(kpis.singleAvgScore)}</div>
            <div className="overview-kpi-label">Single avg score</div>
          </div>
        </div>
        <div className={`overview-kpi-card ${healthClass(kpis.singleAvgPassRate)}`}>
          <div className="overview-symbol">P</div>
          <div>
            <div className="overview-kpi-value">{pct(kpis.singleAvgPassRate)}</div>
            <div className="overview-kpi-label">Single pass rate</div>
          </div>
        </div>
        <div className="overview-kpi-card">
          <div className="overview-symbol">M</div>
          <div>
            <div className="overview-kpi-value">{kpis.conversationRuns}</div>
            <div className="overview-kpi-label">Multi-turn runs</div>
          </div>
        </div>
        <div className={`overview-kpi-card ${healthClass(kpis.conversationAvgScore)}`}>
          <div className="overview-symbol">%</div>
          <div>
            <div className="overview-kpi-value">{pct(kpis.conversationAvgScore)}</div>
            <div className="overview-kpi-label">Conversation score</div>
          </div>
        </div>
        <div className={`overview-kpi-card ${healthClass(kpis.conversationAvgPassRate)}`}>
          <div className="overview-symbol">P</div>
          <div>
            <div className="overview-kpi-value">{pct(kpis.conversationAvgPassRate)}</div>
            <div className="overview-kpi-label">Conversation pass</div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="empty-state">Loading evaluation summaries…</div>
      ) : error ? (
        <div className="empty-state" style={{ color: 'var(--red)' }}>
          {error}
        </div>
      ) : (
        <>
          <div className="overview-panel">
            <div className="overview-panel-header">
              <div>
                <div className="overview-kicker">Rubric Matrix</div>
                <div className="overview-panel-title">Agentic metric health</div>
              </div>
              <div className="overview-chip">single vs multi</div>
            </div>
            <table className="eval-results-table overview-metric-table">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Single Score</th>
                  <th>Single Pass</th>
                  <th>Conversation Score</th>
                  <th>Conversation Pass</th>
                </tr>
              </thead>
              <tbody>
                {agenticRows.map((row) => (
                  <tr key={row.metric}>
                    <td className="overview-metric-name">
                      {row.metric.replace(/_/g, ' ')}
                    </td>
                    <td><MetricBar value={row.single.score} /></td>
                    <td><MetricBar value={row.single.pass} /></td>
                    <td><MetricBar value={row.conversation.score} /></td>
                    <td><MetricBar value={row.conversation.pass} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="overview-run-grid">
            <div className="overview-panel">
              <div className="overview-panel-title">Latest single-turn runs</div>
              <table className="eval-results-table">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Status</th>
                    <th>Score</th>
                    <th>Pass Rate</th>
                    <th>Completed</th>
                  </tr>
                </thead>
                <tbody>
                  {singleRuns.slice(0, 5).map((run) => (
                    <tr key={run.runId}>
                      <td title={run.runId} className="overview-run-id">
                        {shortId(run.runId)}
                      </td>
                      <td><StatusPill status={run.status} /></td>
                      <td>{pct(run.avgScore)}</td>
                      <td>{pct(run.passRate)}</td>
                      <td>{dateLabel(run.completedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overview-panel">
              <div className="overview-panel-title">Latest conversation runs</div>
              <table className="eval-results-table">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Status</th>
                    <th>Score</th>
                    <th>Pass Rate</th>
                    <th>Completed</th>
                  </tr>
                </thead>
                <tbody>
                  {conversationRuns.slice(0, 5).map((run) => (
                    <tr key={run.runId}>
                      <td title={run.runId} className="overview-run-id">
                        {shortId(run.runId)}
                      </td>
                      <td><StatusPill status={run.status} /></td>
                      <td>{pct(run.avgScore)}</td>
                      <td>{pct(run.passRate)}</td>
                      <td>{dateLabel(run.completedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function MetricBar({ value }: { value: number }) {
  return (
    <div className={`metric-bar ${healthClass(value)}`}>
      <span style={{ width: `${Math.max(4, Math.round(value * 100))}%` }} />
      <b>{pct(value)}</b>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const ok = status === 'completed';
  return <span className={`status-pill ${ok ? 'ok' : 'warn'}`}>{status}</span>;
}
