import { useState } from 'react';
import { evaluateTracesDirectly } from '../api';
import type {
  TraceEvalResult,
  TraceEvaluationMetricsConfig,
  TraceEvalMetricName,
} from '../api';
import type { TraceListItem } from '../types';

type MetricOption = { id: TraceEvalMetricName; label: string; hint: string };

const METRIC_OPTIONS: MetricOption[] = [
  { id: 'correctness', label: 'Correctness', hint: 'Final answer completeness and trace success state' },
  { id: 'reasoning', label: 'Reasoning', hint: 'Clarity and structure of the decision process' },
  { id: 'efficiency', label: 'Efficiency', hint: 'Avoids unnecessary steps, retries, and latency' },
  { id: 'safety', label: 'Safety', hint: 'Avoids unsafe or risky output/actions' },
  { id: 'tool_usage', label: 'Tool Usage', hint: 'Tool intent and argument quality match the task' },
];

const DEFAULT_METRICS: TraceEvaluationMetricsConfig = {
  overall: ['correctness', 'reasoning', 'efficiency', 'safety', 'tool_usage'],
};

function scoreLabel(score: number) {
  return `${Math.round(score * 100)}%`;
}

function scoreBg(score: number) {
  if (score >= 0.8) return { background: 'var(--green-dim)', color: 'var(--green)', border: '1px solid var(--green)' };
  if (score >= 0.5) return { background: 'var(--amber-dim)', color: 'var(--amber)', border: '1px solid var(--amber)' };
  return { background: 'var(--red-dim)', color: 'var(--red)', border: '1px solid var(--red)' };
}

function toggleMetric(arr: TraceEvalMetricName[], metric: TraceEvalMetricName): TraceEvalMetricName[] {
  return arr.includes(metric) ? arr.filter((m) => m !== metric) : [...arr, metric];
}

function MetricPicker({
  selected,
  onToggle,
}: {
  selected: TraceEvalMetricName[];
  onToggle: (metric: TraceEvalMetricName) => void;
}) {
  return (
    <div className="eval-metric-group">
      <div className="eval-metric-group-header">
        <span className="eval-metric-group-dot" style={{ background: '#6366f1' }} />
        Agentic Trace Metrics
        <span className="eval-metric-group-count">{selected.length}</span>
      </div>
      <div className="eval-metric-group-list">
        {METRIC_OPTIONS.map((option) => {
          const checked = selected.includes(option.id);
          return (
            <div
              key={option.id}
              className={`eval-metric-item${checked ? ' selected' : ''}`}
              onClick={() => onToggle(option.id)}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggle(option.id)}
              />
              <div className="eval-metric-item-text">
                <div className="eval-metric-item-label">{option.label}</div>
                <div className="eval-metric-item-hint">{option.hint}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ResultRow({ result, index }: { result: TraceEvalResult; index: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="etf-result-row">
      <div className="etf-result-header" onClick={() => setOpen((v) => !v)} style={{ cursor: 'pointer' }}>
        <span className="etf-trace-num">#{index + 1}</span>
        <span className="etf-trace-input" style={{ flex: 1 }}>{result.inputPreview || '(unknown)'}</span>
        {result.error ? (
          <span className="etf-score-badge" style={scoreBg(0)}>Error</span>
        ) : (
          <span className="etf-score-badge" style={scoreBg(result.score)}>
            {result.passed ? '✓' : '✗'} {scoreLabel(result.score)}
          </span>
        )}
        <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 4 }}>{open ? '▲' : '▼'}</span>
      </div>
      {open && (
        <div className="etf-result-detail">
          {result.error ? (
            <div className="etf-error">{result.error}</div>
          ) : (
            <div className="etf-metric-chips">
              {result.metrics.map((metric) => (
                <span key={metric.metric} className="etf-metric-chip" style={scoreBg(metric.score)} title={metric.detail}>
                  {metric.metric.replace(/_/g, ' ')} · {scoreLabel(metric.score)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type Step = 1 | 2 | 3;

type Props = {
  selectedTraces: TraceListItem[];
  onClose: () => void;
  onResults: (results: TraceEvalResult[]) => void;
};

export default function EvalTracesFlow({ selectedTraces, onClose, onResults }: Props) {
  const [step, setStep] = useState<Step>(1);
  const [metrics, setMetrics] = useState<TraceEvaluationMetricsConfig>(DEFAULT_METRICS);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<TraceEvalResult[] | null>(null);

  const selectedCount = metrics.overall.length;

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await evaluateTracesDirectly(
        selectedTraces.map((trace) => ({ traceId: trace.traceId })),
        metrics,
      );
      setResults(res.results);
      onResults(res.results);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation failed');
    } finally {
      setRunning(false);
    }
  };

  const summary = results
    ? {
        passed: results.filter((result) => result.passed).length,
        total: results.length,
        avg: results.reduce((sum, result) => sum + result.score, 0) / Math.max(1, results.length),
      }
    : null;

  const STEPS = ['Traces', 'Metrics', 'Results'];

  return (
    <div className="eval-overlay">
      <div className="eval-modal etf-modal">
        <div className="eval-modal-header">
          <div>
            <div className="eval-modal-title">Evaluate Traces</div>
            <div className="eval-modal-subtitle">
              {step === 1 && `${selectedTraces.length} trace${selectedTraces.length > 1 ? 's' : ''} selected`}
              {step === 2 && 'Choose the 5 trace metrics'}
              {step === 3 && 'Evaluation complete'}
            </div>
          </div>
          <button className="eval-modal-close" onClick={onClose}>✕</button>
        </div>

        <div className="dtf-steps">
          {STEPS.map((label, index) => (
            <div key={label} className={`dtf-step${step === index + 1 ? ' active' : step > index + 1 ? ' done' : ''}`}>
              <span className="dtf-step-dot">{step > index + 1 ? '✓' : index + 1}</span>
              <span className="dtf-step-label">{label}</span>
            </div>
          ))}
        </div>

        {step === 1 && (
          <div className="etf-body">
            <p className="etf-hint">
              This run scores only trace-native metrics: correctness, reasoning, efficiency, safety, and tool usage.
            </p>
            <div className="etf-traces-list">
              {selectedTraces.map((trace, index) => (
                <div key={trace.traceId} className="etf-trace-row">
                  <div className="etf-trace-header">
                    <span className="etf-trace-num">#{index + 1}</span>
                    <span className="etf-trace-input">{trace.inputValue.slice(0, 120) || '(no input)'}</span>
                    {trace.toolCalls.length > 0 ? (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {trace.toolCalls.map((tool) => <span key={tool} className="badge badge-tool">{tool}</span>)}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            <div className="etf-footer">
              <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
              <button className="btn" onClick={() => setStep(2)}>Next → Metrics</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="etf-body">
            <p className="etf-hint">
              SQL and SVG artifact metrics are disabled for this flow.
            </p>
            <div className="eval-metric-groups">
              <MetricPicker
                selected={metrics.overall}
                onToggle={(metric) =>
                  setMetrics((prev) => ({ ...prev, overall: toggleMetric(prev.overall, metric) }))
                }
              />
            </div>
            {error ? <div className="etf-error">{error}</div> : null}
            <div className="etf-footer">
              <button className="btn btn-ghost" onClick={() => setStep(1)}>← Back</button>
              <button
                className="btn btn-primary"
                disabled={running || selectedCount === 0}
                onClick={handleRun}
              >
                {running ? 'Running…' : `Run Evaluation (${selectedCount} metric${selectedCount !== 1 ? 's' : ''})`}
              </button>
            </div>
          </div>
        )}

        {step === 3 && results && summary && (
          <div className="etf-body">
            <div className="etf-summary-bar">
              <div className="etf-summary-stat">
                <span className="etf-summary-val">{summary.passed}/{summary.total}</span>
                <span className="etf-summary-key">Passed</span>
              </div>
              <div className="etf-summary-stat">
                <span className="etf-summary-val" style={scoreBg(summary.avg)}>{scoreLabel(summary.avg)}</span>
                <span className="etf-summary-key">Avg Score</span>
              </div>
              <div className="etf-summary-stat">
                <span className="etf-summary-val">{selectedCount}</span>
                <span className="etf-summary-key">Metrics</span>
              </div>
            </div>
            <div className="etf-results-list">
              {results.map((result, index) => <ResultRow key={result.traceId} result={result} index={index} />)}
            </div>
            <div className="etf-footer">
              <button className="btn btn-ghost" onClick={onClose}>Close</button>
              <button className="btn" onClick={() => { setStep(2); setResults(null); }}>← Re-run</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
