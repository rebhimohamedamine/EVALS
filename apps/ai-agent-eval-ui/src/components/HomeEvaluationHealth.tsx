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

function avg(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function pct(value: number): string {
  return `${Math.round((Number.isFinite(value) ? value : 0) * 100)}%`;
}

export default function HomeEvaluationHealth({ projectId }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [single, setSingle] = useState<EvalRunSummary[]>([]);
  const [conversation, setConversation] = useState<ConversationEvalRunSummary[]>([]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    Promise.all([
      listRunSummaries(6, undefined, projectId),
      listConversationRunSummaries(6, undefined, projectId),
    ])
      .then(([singleResp, convResp]) => {
        if (!mounted) return;
        setSingle((singleResp.summaries ?? []).filter((run) => run.status === 'completed'));
        setConversation((convResp.summaries ?? []).filter((run) => run.status === 'completed'));
      })
      .catch((err: Error) => {
        if (!mounted) return;
        setError(err.message || 'Failed to load evaluation health');
      })
      .finally(() => {
        if (!mounted) return;
        setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [projectId]);

  const kpi = useMemo(() => {
    return {
      totalRuns: single.length + conversation.length,
      avgScore: avg([
        ...single.map((run) => run.avgScore),
        ...conversation.map((run) => run.avgScore),
      ]),
      avgPassRate: avg([
        ...single.map((run) => run.passRate),
        ...conversation.map((run) => run.passRate),
      ]),
      avgConversationsPerRun: avg(conversation.map((run) => run.totalConversations)),
    };
  }, [single, conversation]);

  const lowestAgentic = useMemo(() => {
    const rows = AGENTIC_METRICS.map((metric) => {
      const singleScore = avg(
        single
          .map((run) => run.overallMetricAvgScores?.[metric])
          .filter((v): v is number => typeof v === 'number'),
      );
      const conversationScore = avg(
        conversation
          .map((run) => run.conversationMetricAvgScores?.[metric])
          .filter((v): v is number => typeof v === 'number'),
      );
      const blended = avg([singleScore, conversationScore]);
      return { metric, score: blended };
    });
    return rows.sort((a, b) => a.score - b.score).slice(0, 3);
  }, [conversation, single]);

  return (
    <div style={{ marginTop: 16, border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Evaluation Health</div>
      {loading ? (
        <div className="empty-state">Loading evaluation health…</div>
      ) : error ? (
        <div className="empty-state" style={{ color: 'var(--red)' }}>{error}</div>
      ) : (
        <>
          <div className="stats-grid" style={{ marginBottom: 10 }}>
            <div className="stat-card"><div className="stat-value">{kpi.totalRuns}</div><div className="stat-label">Completed Runs</div></div>
            <div className="stat-card"><div className="stat-value">{pct(kpi.avgScore)}</div><div className="stat-label">Average Score</div></div>
            <div className="stat-card"><div className="stat-value">{pct(kpi.avgPassRate)}</div><div className="stat-label">Average Pass Rate</div></div>
            <div className="stat-card"><div className="stat-value">{Math.round(kpi.avgConversationsPerRun || 0)}</div><div className="stat-label">Avg Conversations / Run</div></div>
          </div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Top Agentic Gaps</div>
          {lowestAgentic.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No agentic metrics found yet.</div>
          ) : (
            <div style={{ display: 'grid', gap: 6 }}>
              {lowestAgentic.map((row) => (
                <div
                  key={row.metric}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12,
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '6px 8px',
                  }}
                >
                  <span style={{ textTransform: 'uppercase', letterSpacing: '.04em' }}>
                    {row.metric.replace(/_/g, ' ')}
                  </span>
                  <span style={{ fontFamily: 'var(--mono)' }}>{pct(row.score)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
