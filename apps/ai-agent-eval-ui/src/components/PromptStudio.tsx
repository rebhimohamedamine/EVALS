/**
 * Prompt Studio — Three-panel prompt management UI.
 *
 * Panel 1 — Prompt Browser: list of prompts + version history
 * Panel 2 — Version Inspector: side-by-side diff between two selected versions
 * Panel 3 — Playground: variable form + live preview + LLM run
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getPromptVersion,
  labelPromptVersion,
  listPrompts,
  listPromptVersions,
  renderPrompt,
  runPrompt,
  type PromptSummary,
  type PromptVariable,
  type PromptVersion,
} from '../api';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function timeAgo(dateStr: string): string {
  const ms = Date.now() - new Date(dateStr).getTime();
  const min = Math.floor(ms / 60000);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function shortHash(hash: string): string {
  return hash.substring(0, 7);
}

function computeLineDiff(a: string, b: string): Array<{ type: 'same' | 'removed' | 'added'; line: string }> {
  const linesA = a.split('\n');
  const linesB = b.split('\n');
  const diff: Array<{ type: 'same' | 'removed' | 'added'; line: string }> = [];

  let i = 0;
  let j = 0;
  while (i < linesA.length || j < linesB.length) {
    const lineA = linesA[i];
    const lineB = linesB[j];

    if (i >= linesA.length) {
      diff.push({ type: 'added', line: lineB! });
      j++;
    } else if (j >= linesB.length) {
      diff.push({ type: 'removed', line: lineA! });
      i++;
    } else if (lineA === lineB) {
      diff.push({ type: 'same', line: lineA });
      i++;
      j++;
    } else {
      diff.push({ type: 'removed', line: lineA });
      diff.push({ type: 'added', line: lineB });
      i++;
      j++;
    }
  }
  return diff;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function VariableForm({
  variables,
  vars,
  onChange,
}: {
  variables: PromptVariable[];
  vars: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  if (variables.length === 0) {
    return (
      <div className="ps-empty-hint">
        No variables declared for this prompt. You can still test it below.
      </div>
    );
  }
  return (
    <div className="ps-var-grid">
      {variables.map((v) => (
        <div key={v.name} className="ps-var-row">
          <label className="ps-var-label" htmlFor={`ps-var-${v.name}`}>
            <span className="ps-var-name">{v.name}</span>
            {v.required && <span className="ps-var-required">*</span>}
            {v.description && <span className="ps-var-desc">{v.description}</span>}
          </label>
          <input
            id={`ps-var-${v.name}`}
            className="ps-var-input"
            value={vars[v.name] ?? ''}
            onChange={(e) => onChange(v.name, e.target.value)}
            placeholder={`${v.type} value`}
          />
        </div>
      ))}
    </div>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function PromptStudio() {
  // Panel 1 state
  const [prompts, setPrompts] = useState<PromptSummary[]>([]);
  const [loadingPrompts, setLoadingPrompts] = useState(true);
  const [promptsError, setPromptsError] = useState<string | null>(null);
  const [selectedPromptId, setSelectedPromptId] = useState<string | null>(null);
  const [versions, setVersions] = useState<PromptVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  // Panel 2 state (version inspector + diff)
  const [diffVersionA, setDiffVersionA] = useState<number | null>(null);
  const [diffVersionB, setDiffVersionB] = useState<number | null>(null);
  const [versionDetailA, setVersionDetailA] = useState<PromptVersion | null>(null);
  const [versionDetailB, setVersionDetailB] = useState<PromptVersion | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [labelingVersion, setLabelingVersion] = useState<number | null>(null);

  // Panel 3 state (playground)
  const [playgroundVersion, setPlaygroundVersion] = useState<number | null>(null);
  const [vars, setVars] = useState<Record<string, string>>({});
  const [rendered, setRendered] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<{
    response: string;
    promptTokens?: number;
    completionTokens?: number;
    latencyMs: number;
  } | null>(null);
  const [renderLoading, setRenderLoading] = useState(false);
  const [runLoading, setRunLoading] = useState(false);
  const [playgroundError, setPlaygroundError] = useState<string | null>(null);

  const refreshRef = useRef(0);

  // ── Load prompts ─────────────────────────────────────────────────────────────

  useEffect(() => {
    setLoadingPrompts(true);
    listPrompts()
      .then(({ prompts: p }) => {
        setPrompts(p);
        setPromptsError(null);
      })
      .catch((err: Error) => setPromptsError(err.message))
      .finally(() => setLoadingPrompts(false));
  }, [refreshRef.current]);

  // ── Load versions when a prompt is selected ───────────────────────────────────

  useEffect(() => {
    if (!selectedPromptId) {
      setVersions([]);
      return;
    }
    setLoadingVersions(true);
    listPromptVersions(selectedPromptId)
      .then(({ versions: v }) => setVersions(v))
      .catch(() => setVersions([]))
      .finally(() => setLoadingVersions(false));
  }, [selectedPromptId]);

  // ── Load version details for diff ────────────────────────────────────────────

  useEffect(() => {
    if (!selectedPromptId || diffVersionA == null) {
      setVersionDetailA(null);
      return;
    }
    getPromptVersion(selectedPromptId, diffVersionA)
      .then(setVersionDetailA)
      .catch(() => setVersionDetailA(null));
  }, [selectedPromptId, diffVersionA]);

  useEffect(() => {
    if (!selectedPromptId || diffVersionB == null) {
      setVersionDetailB(null);
      return;
    }
    getPromptVersion(selectedPromptId, diffVersionB)
      .then(setVersionDetailB)
      .catch(() => setVersionDetailB(null));
  }, [selectedPromptId, diffVersionB]);

  // ── Actions ───────────────────────────────────────────────────────────────────

  const handleSelectPrompt = useCallback((id: string) => {
    setSelectedPromptId(id);
    setDiffVersionA(null);
    setDiffVersionB(null);
    setVersionDetailA(null);
    setVersionDetailB(null);
    setPlaygroundVersion(null);
    setVars({});
    setRendered(null);
    setRunResult(null);
    setPlaygroundError(null);
  }, []);

  const handlePreview = useCallback(async () => {
    if (!selectedPromptId) return;
    setRenderLoading(true);
    setPlaygroundError(null);
    try {
      const varsToSend = Object.fromEntries(
        Object.entries(vars).filter(([, v]) => v.trim().length > 0),
      );
      const result = await renderPrompt(selectedPromptId, {
        vars: varsToSend,
        version: playgroundVersion ?? undefined,
      });
      setRendered(result.rendered);
    } catch (err) {
      setPlaygroundError(err instanceof Error ? err.message : 'Render failed');
    } finally {
      setRenderLoading(false);
    }
  }, [selectedPromptId, playgroundVersion, vars]);

  const handleRun = useCallback(async () => {
    if (!selectedPromptId) return;
    setRunLoading(true);
    setPlaygroundError(null);
    try {
      const varsToSend = Object.fromEntries(
        Object.entries(vars).filter(([, v]) => v.trim().length > 0),
      );
      const result = await runPrompt(selectedPromptId, {
        vars: varsToSend,
        version: playgroundVersion ?? undefined,
      });
      setRendered(result.rendered);
      setRunResult({
        response: result.response,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      setPlaygroundError(err instanceof Error ? err.message : 'Run failed');
    } finally {
      setRunLoading(false);
    }
  }, [selectedPromptId, playgroundVersion, vars]);

  const handleSetLabel = useCallback(
    async (version: number) => {
      if (!selectedPromptId || !labelInput.trim()) return;
      setLabelingVersion(version);
      try {
        await labelPromptVersion(selectedPromptId, version, labelInput.trim());
        setLabelInput('');
        // Refresh versions
        const { versions: v } = await listPromptVersions(selectedPromptId);
        setVersions(v);
      } catch (err) {
        console.error('Label failed:', err);
      } finally {
        setLabelingVersion(null);
      }
    },
    [selectedPromptId, labelInput],
  );

  const selectedPrompt = prompts.find((p) => p.id === selectedPromptId) ?? null;
  const diffLines =
    versionDetailA && versionDetailB
      ? computeLineDiff(versionDetailA.template, versionDetailB.template)
      : null;

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div className="ps-root">
      {/* ── Panel 1: Prompt Browser ───────────────────────────────────────── */}
      <aside className="ps-panel ps-browser">
        <div className="ps-panel-header">
          <span className="ps-panel-title">Prompt Registry</span>
          <button
            className="btn btn-ghost ps-refresh-btn"
            onClick={() => { refreshRef.current += 1; }}
            title="Refresh prompt list"
          >
            ↻
          </button>
        </div>

        {loadingPrompts ? (
          <div className="ps-loading">Loading prompts…</div>
        ) : promptsError ? (
          <div className="ps-error">{promptsError}</div>
        ) : prompts.length === 0 ? (
          <div className="ps-empty">
            No prompts registered yet.
            <br />
            Run an eval suite to push prompts automatically.
          </div>
        ) : (
          <ul className="ps-prompt-list">
            {prompts.map((p) => (
              <li
                key={p.id}
                className={`ps-prompt-item${selectedPromptId === p.id ? ' active' : ''}`}
                role="button"
                tabIndex={0}
                id={`ps-prompt-${p.id}`}
                onClick={() => handleSelectPrompt(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectPrompt(p.id);
                  }
                }}
              >
                <div className="ps-prompt-alias">{p.alias}</div>
                <div className="ps-prompt-id mono">{p.id}</div>
                {p.latestVersion && (
                  <div className="ps-prompt-meta">
                    <span className="ps-badge">v{p.latestVersion.version}</span>
                    {p.latestVersion.label && (
                      <span className="ps-badge ps-badge-label">{p.latestVersion.label}</span>
                    )}
                    <span className="ps-prompt-time">
                      {timeAgo(p.latestVersion.committedAt)}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* Versions sub-list */}
        {selectedPromptId && versions.length > 0 && (
          <div className="ps-versions-section">
            <div className="ps-versions-header">Version History</div>
            {loadingVersions ? (
              <div className="ps-loading">Loading…</div>
            ) : (
              <ul className="ps-version-list">
                {versions.map((v) => (
                  <li key={v.id} className="ps-version-item">
                    <div className="ps-version-main">
                      <span className="ps-badge">v{v.version}</span>
                      {v.label && <span className="ps-badge ps-badge-label">{v.label}</span>}
                      <span className="ps-version-hash mono">{shortHash(v.hash)}</span>
                      <span className="ps-version-time">{timeAgo(v.committedAt)}</span>
                    </div>
                    <div className="ps-version-actions">
                      <button
                        className="ps-btn-micro"
                        id={`ps-diff-a-${v.version}`}
                        onClick={() => setDiffVersionA(v.version)}
                        title="Set as Diff A"
                      >
                        A
                      </button>
                      <button
                        className="ps-btn-micro"
                        id={`ps-diff-b-${v.version}`}
                        onClick={() => setDiffVersionB(v.version)}
                        title="Set as Diff B"
                      >
                        B
                      </button>
                      <button
                        className="ps-btn-micro"
                        id={`ps-play-${v.version}`}
                        onClick={() => setPlaygroundVersion(v.version)}
                        title="Use in Playground"
                      >
                        ▶
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </aside>

      {/* ── Panel 2: Version Inspector / Diff ────────────────────────────────── */}
      <section className="ps-panel ps-inspector">
        <div className="ps-panel-header">
          <span className="ps-panel-title">
            Version Inspector
            {selectedPrompt ? ` — ${selectedPrompt.alias}` : ''}
          </span>
        </div>

        {!selectedPromptId ? (
          <div className="ps-empty">Select a prompt from the browser to inspect versions.</div>
        ) : !diffVersionA && !diffVersionB ? (
          <div className="ps-empty">
            Click <strong>A</strong> and <strong>B</strong> on any two versions to diff them.
          </div>
        ) : (
          <>
            <div className="ps-diff-header">
              <div className="ps-diff-label">
                {versionDetailA ? (
                  <>
                    <span className="ps-badge">v{versionDetailA.version}</span>
                    {versionDetailA.label && (
                      <span className="ps-badge ps-badge-label">{versionDetailA.label}</span>
                    )}
                    <span className="mono ps-hash">{shortHash(versionDetailA.hash)}</span>
                  </>
                ) : (
                  diffVersionA ? <span className="ps-loading">Loading v{diffVersionA}…</span> : '—'
                )}
              </div>
              <div className="ps-diff-arrow">→</div>
              <div className="ps-diff-label">
                {versionDetailB ? (
                  <>
                    <span className="ps-badge">v{versionDetailB.version}</span>
                    {versionDetailB.label && (
                      <span className="ps-badge ps-badge-label">{versionDetailB.label}</span>
                    )}
                    <span className="mono ps-hash">{shortHash(versionDetailB.hash)}</span>
                  </>
                ) : (
                  diffVersionB ? <span className="ps-loading">Loading v{diffVersionB}…</span> : '—'
                )}
              </div>
            </div>

            {diffLines ? (
              <pre className="ps-diff-block">
                {diffLines.map((dl, idx) => (
                  <div
                    key={idx}
                    className={`ps-diff-line ${dl.type === 'added' ? 'ps-diff-added' : dl.type === 'removed' ? 'ps-diff-removed' : 'ps-diff-same'}`}
                  >
                    <span className="ps-diff-gutter">
                      {dl.type === 'added' ? '+' : dl.type === 'removed' ? '−' : ' '}
                    </span>
                    {dl.line}
                  </div>
                ))}
              </pre>
            ) : (
              <div className="ps-empty">Select both A and B versions to see the diff.</div>
            )}

            {/* Label setter */}
            {versionDetailB && (
              <div className="ps-label-form">
                <span className="ps-label-hint">Set label on v{versionDetailB.version}:</span>
                <input
                  id="ps-label-input"
                  className="ps-label-input"
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder="production, staging, …"
                />
                <button
                  id="ps-set-label-btn"
                  className="btn"
                  disabled={!labelInput.trim() || labelingVersion !== null}
                  onClick={() => void handleSetLabel(versionDetailB.version)}
                >
                  {labelingVersion === versionDetailB.version ? 'Setting…' : 'Set Label'}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* ── Panel 3: Playground ──────────────────────────────────────────────── */}
      <section className="ps-panel ps-playground">
        <div className="ps-panel-header">
          <span className="ps-panel-title">
            Playground
            {playgroundVersion != null ? (
              <span className="ps-badge" style={{ marginLeft: 8 }}>
                v{playgroundVersion}
              </span>
            ) : null}
          </span>
        </div>

        {!selectedPromptId ? (
          <div className="ps-empty">Select a prompt to open the playground.</div>
        ) : (
          <>
            {/* Variable form */}
            <div className="ps-section-label">Variables</div>
            <VariableForm
              variables={selectedPrompt?.variables ?? []}
              vars={vars}
              onChange={(key, value) => setVars((prev) => ({ ...prev, [key]: value }))}
            />

            {/* Action buttons */}
            <div className="ps-playground-actions">
              <button
                id="ps-preview-btn"
                className="btn btn-ghost"
                onClick={() => void handlePreview()}
                disabled={renderLoading}
              >
                {renderLoading ? 'Rendering…' : 'Preview ↓'}
              </button>
              <button
                id="ps-run-btn"
                className="btn"
                onClick={() => void handleRun()}
                disabled={runLoading}
              >
                {runLoading ? 'Running…' : 'Run →'}
              </button>
            </div>

            {playgroundError && (
              <div className="ps-playground-error">{playgroundError}</div>
            )}

            {/* Rendered preview */}
            {rendered != null && (
              <div className="ps-preview-section">
                <div className="ps-section-label">Rendered Prompt</div>
                <pre className="ps-preview-block">{rendered}</pre>
              </div>
            )}

            {/* LLM run result */}
            {runResult && (
              <div className="ps-result-section">
                <div className="ps-section-label">
                  Response
                  <span className="ps-result-meta">
                    {runResult.latencyMs}ms
                    {runResult.promptTokens != null && ` · ${runResult.promptTokens}pt`}
                    {runResult.completionTokens != null && ` + ${runResult.completionTokens}ct`}
                  </span>
                </div>
                <pre className="ps-result-block">{runResult.response}</pre>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
