import { useEffect, useMemo, useState } from 'react';
import {
  createDashboardProject,
  deleteDashboardProject,
  fetchDashboardProjects,
  fetchDbHealth,
  fetchTrace,
  fetchTraces,
  fetchTraceEval,
  invalidateTraceListCache,
} from './api';
import type { TraceEvalResult } from './api';
import type { TraceDetail, TraceListItem } from './types';
import SessionsTable, { type SessionGroup } from './components/SessionsTable';
import TracesTable from './components/TracesTable';
import TimelinePanel from './components/TimelinePanel';
import CreateEvalFlow from './components/CreateEvalFlow';
import Dashboard from './components/Dashboard';
import LlmJudgeView from './components/LlmJudgeView';
import DatasetsPage from './components/DatasetsPage';
import ComparePage from './components/ComparePage';
import ConversationDatasetsPage from './components/ConversationDatasetsPage';
import ConversationResultDetail from './components/ConversationResultDetail';
import ConversationComparePage from './components/ConversationComparePage';
import EvaluationOverview from './components/EvaluationOverview';
import HomeEvaluationHealth from './components/HomeEvaluationHealth';
import BenchmarksPage from './components/BenchmarksPage';
import PromptStudio from './components/PromptStudio';

const LOOKBACK_OPTIONS = ['1h', '3h', '6h', '12h', '24h', '7d', '14d', '30d', 'all'];
const LIMIT_OPTIONS = [20, 50, 100];
const STATUS_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'ok', label: 'OK' },
  { value: 'error', label: 'Error' },
];

type TopPage = 'home' | 'evaluation' | 'tracing' | 'prompt-studio';
type EvalTab = 'overview' | 'single-turn' | 'multi-turn' | 'benchmarks' | 'compare' | 'llm-judge';
type EvalCompareMode = 'single-turn' | 'conversation';
type ThemeMode = 'blend' | 'legacy';
type CompareParams = { dataset: string; versionA: string; versionB: string };

type DbHealthNotice = {
  status: 'degraded' | 'error';
  message: string;
  updatedAt: number;
};

type ProjectOption = {
  id: string;
  name: string;
  traceCount: number;
  lastActive: string | null;
};

const PROJECTS_STORAGE_KEY = 'qwery.eval.projects.v1';
const SELECTED_PROJECT_STORAGE_KEY = 'qwery.eval.selected-project.v1';

function resolveRoute(pathname: string): { page: TopPage; tab: EvalTab } {
  const clean = pathname.trim().toLowerCase();
  if (clean.startsWith('/tracing')) {
    return { page: 'tracing', tab: 'overview' };
  }
  if (clean.startsWith('/evaluation')) {
    const segment = clean.split('/')[2] ?? 'overview';
    const tab: EvalTab =
      segment === 'single-turn' ||
      segment === 'multi-turn' ||
      segment === 'benchmarks' ||
      segment === 'compare' ||
      segment === 'llm-judge'
        ? segment
        : 'overview';
    return { page: 'evaluation', tab };
  }
  return { page: 'home', tab: 'overview' };
}

function routePath(page: TopPage, tab: EvalTab): string {
  if (page === 'home') return '/home';
  if (page === 'tracing') return '/tracing';
  return `/evaluation/${tab}`;
}

function parseStoredProjects(raw: string | null): ProjectOption[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Array<{ id?: unknown; name?: unknown }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map<ProjectOption | null>((entry) => {
        const id = typeof entry.id === 'string' ? entry.id.trim() : '';
        const name = typeof entry.name === 'string' ? entry.name.trim() : '';
        if (!id || !name) return null;
        return { id, name, traceCount: 0, lastActive: null };
      })
      .filter((entry): entry is ProjectOption => entry !== null);
  } catch {
    return [];
  }
}

function persistProjects(projects: ProjectOption[]): void {
  const data = projects.map((project) => ({ id: project.id, name: project.name }));
  localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(data));
}

function toProjectId(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length > 0) return slug;
  return `project-${Math.random().toString(36).slice(2, 8)}`;
}

function formatProjectName(projectId: string): string {
  const cleaned = projectId.trim();
  if (!cleaned) return 'Untitled Project';
  return cleaned
    .split(/[-_]/g)
    .filter(Boolean)
    .map((token) => token.charAt(0).toUpperCase() + token.slice(1))
    .join(' ');
}

function mergeProjects(local: ProjectOption[], server: ProjectOption[]): ProjectOption[] {
  const map = new Map<string, ProjectOption>();
  local.forEach((project) => map.set(project.id, project));
  server.forEach((project) => {
    const existing = map.get(project.id);
    if (!existing) {
      map.set(project.id, project);
      return;
    }
    map.set(project.id, {
      ...existing,
      traceCount: Math.max(existing.traceCount, project.traceCount),
      lastActive: existing.lastActive ?? project.lastActive,
      name: existing.name || project.name,
    });
  });
  return Array.from(map.values()).sort((a, b) => {
    const aMs = a.lastActive ? Date.parse(a.lastActive) : 0;
    const bMs = b.lastActive ? Date.parse(b.lastActive) : 0;
    return bMs - aMs;
  });
}

function healthNotice(payload: unknown): DbHealthNotice | null {
  const p = payload as {
    status?: string;
    database?: {
      reachable?: boolean;
      message?: string;
      error?: string;
      features?: {
        evalDatasetProjectScope?: boolean;
        conversationDatasetProjectScope?: boolean;
      };
    };
  };
  if (
    p.status === 'ok' &&
    p.database?.reachable !== false &&
    p.database?.features?.evalDatasetProjectScope !== false &&
    p.database?.features?.conversationDatasetProjectScope !== false
  ) {
    return null;
  }
  const missingProjectScope =
    p.database?.features?.evalDatasetProjectScope === false ||
    p.database?.features?.conversationDatasetProjectScope === false;
  return {
    status:
      p.status === 'error' || p.database?.reachable === false ? 'error' : 'degraded',
    message: missingProjectScope
      ? 'DB schema migration pending: dataset project scoping is not fully enabled'
      : p.database?.error ??
        p.database?.message ??
        'Database connectivity degraded',
    updatedAt: Date.now(),
  };
}

function isProjectScopePending(payload: unknown): boolean {
  const p = payload as {
    database?: {
      features?: {
        evalDatasetProjectScope?: boolean;
        conversationDatasetProjectScope?: boolean;
      };
    };
  };
  return (
    p.database?.features?.evalDatasetProjectScope === false ||
    p.database?.features?.conversationDatasetProjectScope === false
  );
}

export default function App() {
  const initialRoute =
    typeof window === 'undefined'
      ? { page: 'home' as TopPage, tab: 'overview' as EvalTab }
      : resolveRoute(window.location.pathname);

  const [activePage, setActivePage] = useState<TopPage>(initialRoute.page);
  const [evalTab, setEvalTab] = useState<EvalTab>(initialRoute.tab);
  const [compareMode, setCompareMode] = useState<EvalCompareMode>('single-turn');
  const [themeMode, setThemeMode] = useState<ThemeMode>('blend');

  const [showEvalFlow, setShowEvalFlow] = useState(false);
  const [preselectedDatasetId, setPreselectedDatasetId] = useState<string | undefined>();
  const [compareParams, setCompareParams] = useState<CompareParams | undefined>();
  const [conversationCompareParams, setConversationCompareParams] = useState<CompareParams | undefined>();
  const [conversationRunId, setConversationRunId] = useState<string | undefined>();

  const [lookback, setLookback] = useState('14d');
  const [limit, setLimit] = useState(50);
  const [refreshToken, setRefreshToken] = useState(0);
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [modelFilter, setModelFilter] = useState('all');
  const [toolFilter, setToolFilter] = useState('all');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [traces, setTraces] = useState<TraceListItem[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [traceDetail, setTraceDetail] = useState<TraceDetail | null>(null);
  const [evalResults, setEvalResults] = useState<Map<string, TraceEvalResult>>(new Map());

  const [dbNotice, setDbNotice] = useState<DbHealthNotice | null>(null);
  const [projectScopePending, setProjectScopePending] = useState(false);

  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectNameInput, setProjectNameInput] = useState('');
  const [projectCreatePending, setProjectCreatePending] = useState(false);
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null);
  const [projectOptions, setProjectOptions] = useState<ProjectOption[]>(() => {
    if (typeof window === 'undefined') return [];
    return parseStoredProjects(localStorage.getItem(PROJECTS_STORAGE_KEY));
  });
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    if (window.location.pathname === '/project') return null;
    const stored = localStorage.getItem(SELECTED_PROJECT_STORAGE_KEY);
    return stored && stored.trim().length > 0 ? stored : null;
  });

  const selectedProject = useMemo(
    () => projectOptions.find((project) => project.id === selectedProjectId) ?? null,
    [projectOptions, selectedProjectId],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    persistProjects(projectOptions);
  }, [projectOptions]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!selectedProjectId) {
      localStorage.removeItem(SELECTED_PROJECT_STORAGE_KEY);
      return;
    }
    localStorage.setItem(SELECTED_PROJECT_STORAGE_KEY, selectedProjectId);
  }, [selectedProjectId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!selectedProjectId) {
      if (window.location.pathname !== '/project') {
        window.history.replaceState({}, '', '/project');
      }
      return;
    }
    const next = routePath(activePage, evalTab);
    if (window.location.pathname !== next) {
      window.history.pushState({}, '', next);
    }
  }, [activePage, evalTab, selectedProjectId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      if (window.location.pathname === '/project') {
        setSelectedProjectId(null);
        return;
      }
      const route = resolveRoute(window.location.pathname);
      setActivePage(route.page);
      setEvalTab(route.tab);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let mounted = true;
    setProjectsLoading(true);
    fetchDashboardProjects('all', 3000)
      .then(({ projects }) => {
        if (!mounted) return;
        const serverProjects: ProjectOption[] = (projects ?? []).map((project) => ({
          id: project.projectId,
          name: project.name?.trim() || formatProjectName(project.projectId),
          traceCount: project.traceCount,
          lastActive: project.lastActive,
        }));
        setProjectOptions((current) => mergeProjects(current, serverProjects));
        setProjectsError(null);
      })
      .catch((err: Error) => {
        if (!mounted) return;
        setProjectsError(err.message || 'Could not load projects');
      })
      .finally(() => {
        if (!mounted) return;
        setProjectsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    const runCheck = () => {
      fetchDbHealth()
        .then((payload) => {
          if (!mounted) return;
          setDbNotice(healthNotice(payload));
          setProjectScopePending(isProjectScopePending(payload));
        })
        .catch(() => {
          if (!mounted) return;
          setDbNotice({
            status: 'error',
            message: 'Could not reach health endpoint',
            updatedAt: Date.now(),
          });
          setProjectScopePending(false);
        });
    };
    runCheck();
    const interval = window.setInterval(runCheck, 30000);
    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!selectedProjectId) return;
    if (activePage !== 'home' && activePage !== 'tracing') return;
    let mounted = true;
    setLoading(true);
    setError(null);
    fetchTraces(lookback, limit, selectedProjectId)
      .then((payload) => {
        if (!mounted) return;
        setTraces(payload.traces ?? []);
      })
      .catch((err: Error) => {
        if (!mounted) return;
        setError(err.message || 'Failed to load traces');
      })
      .finally(() => {
        if (!mounted) return;
        setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [activePage, lookback, limit, refreshToken, selectedProjectId]);

  const modelOptions = useMemo(() => {
    const models = new Set<string>();
    traces.forEach((trace) => {
      if (trace.model) models.add(trace.model);
    });
    return Array.from(models.values()).sort();
  }, [traces]);

  const toolOptions = useMemo(() => {
    const tools = new Set<string>();
    traces.forEach((trace) => trace.toolCalls.forEach((tool) => tools.add(tool)));
    return Array.from(tools.values()).sort();
  }, [traces]);

  const filteredTraces = useMemo(() => {
    const normalizedSearch = searchText.trim().toLowerCase();
    return traces.filter((trace) => {
      if (statusFilter !== 'all' && trace.status !== statusFilter) return false;
      if (modelFilter !== 'all' && trace.model !== modelFilter) return false;
      if (toolFilter !== 'all' && !trace.toolCalls.includes(toolFilter)) return false;
      if (!normalizedSearch) return true;
      const haystack = [
        trace.conversationSlug,
        trace.conversationId,
        trace.traceId,
        trace.inputValue,
        trace.model,
        trace.toolCalls.join(' '),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedSearch);
    });
  }, [modelFilter, searchText, statusFilter, toolFilter, traces]);

  const sessions = useMemo<SessionGroup[]>(() => {
    const map = new Map<string, SessionGroup>();
    filteredTraces.forEach((trace, index) => {
      const id = trace.conversationSlug || trace.conversationId || `anon-${index}`;
      const group = map.get(id) || {
        id,
        slug: trace.conversationSlug,
        traces: [],
        tokens: 0,
        firstTime: trace.startTime,
        lastTime: trace.startTime,
        firstMsg: trace.inputValue || '',
        lastMsg: trace.inputValue || '',
      };
      group.traces.push(trace);
      group.tokens += trace.tokens?.total ?? 0;
      if (trace.startTime < group.firstTime) {
        group.firstTime = trace.startTime;
        group.firstMsg = trace.inputValue || '';
      }
      if (trace.startTime > group.lastTime) {
        group.lastTime = trace.startTime;
        group.lastMsg = trace.inputValue || '';
      }
      map.set(id, group);
    });
    return Array.from(map.values()).sort((a, b) => (a.lastTime < b.lastTime ? 1 : -1));
  }, [filteredTraces]);

  const selectedSession = selectedSessionId ? sessions.find((s) => s.id === selectedSessionId) : null;
  const sessionTraces = useMemo(
    () => selectedSession ? [...selectedSession.traces].sort((a, b) => (a.startTime > b.startTime ? 1 : -1)) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedSessionId, selectedSession?.traces.length],
  );
  const sessionTraceKey = sessionTraces.map((trace) => trace.traceId).join(',');

  useEffect(() => {
    if (sessionTraces.length === 0) {
      setEvalResults(new Map());
      return;
    }
    let mounted = true;
    Promise.all(
      sessionTraces.map((trace) =>
        fetchTraceEval(trace.traceId)
          .then(({ result }) => result ? ([trace.traceId, result] as const) : null)
          .catch(() => null),
      ),
    ).then((rows) => {
      if (!mounted) return;
      const next = new Map<string, TraceEvalResult>();
      rows.forEach((row) => {
        if (!row) return;
        next.set(row[0], row[1]);
      });
      setEvalResults(next);
    });
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionTraceKey]);

  useEffect(() => {
    if (!selectedTraceId) {
      setTraceDetail(null);
      return;
    }
    let mounted = true;
    fetchTrace(selectedTraceId)
      .then((detail) => {
        if (!mounted) return;
        setTraceDetail(detail);
      })
      .catch(() => {
        if (!mounted) return;
        setTraceDetail(null);
      });
    return () => {
      mounted = false;
    };
  }, [selectedTraceId]);

  function openEvaluationTab(tab: EvalTab): void {
    setActivePage('evaluation');
    setEvalTab(tab);
  }

  function clearSelectedProject(): void {
    setSelectedProjectId(null);
    setSelectedSessionId(null);
    setSelectedTraceId(null);
    setTraceDetail(null);
  }

  async function createProjectFromInput(): Promise<void> {
    const rawName = projectNameInput.trim();
    if (!rawName || projectCreatePending) return;
    setProjectCreatePending(true);
    try {
      const candidateId = toProjectId(rawName);
      let id = candidateId;
      let name = rawName;
      try {
        const saved = await createDashboardProject({ projectId: candidateId, name: rawName });
        id = saved.projectId?.trim() || candidateId;
        name = saved.name?.trim() || rawName;
        setProjectsError(null);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not persist project in DB';
        setProjectsError(`${message}. Project added locally.`);
      }
      setProjectOptions((current) => {
        const existing = current.find((project) => project.id === id);
        if (existing) {
          return current.map((project) => (project.id === id ? { ...project, name } : project));
        }
        return [{ id, name, traceCount: 0, lastActive: null }, ...current];
      });
      setSelectedProjectId(id);
      setProjectNameInput('');
      setActivePage('home');
      setEvalTab('overview');
    } finally {
      setProjectCreatePending(false);
    }
  }

  async function removeProject(projectId: string): Promise<void> {
    if (!window.confirm(`Remove project "${projectId}" from the existing list?`)) return;
    setDeletingProjectId(projectId);
    try {
      await deleteDashboardProject(projectId);
      setProjectsError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to remove project';
      setProjectsError(message);
    } finally {
      setProjectOptions((current) => current.filter((project) => project.id !== projectId));
      if (selectedProjectId === projectId) clearSelectedProject();
      setDeletingProjectId(null);
    }
  }

  const evalTabLabel =
    evalTab === 'overview'
      ? 'Evaluation'
      : evalTab === 'single-turn'
        ? 'Single-Turn'
        : evalTab === 'multi-turn'
          ? 'Multi-Turn'
          : evalTab === 'benchmarks'
            ? 'Benchmarks'
        : evalTab === 'compare'
          ? 'Compare'
          : 'LLM Judge';

  const evalTabSubtitle =
    evalTab === 'overview'
      ? 'Evaluate quality using datasets, version comparisons, and judge workflows'
      : evalTab === 'single-turn'
        ? 'Manage single-turn datasets, launch runs, and inspect case-level results'
        : evalTab === 'multi-turn'
          ? 'Inspect conversation datasets, turn-by-turn outcomes, and multi-turn runs'
          : evalTab === 'benchmarks'
            ? 'Run and inspect benchmark suites such as BIRD in a dedicated surface'
        : evalTab === 'compare'
          ? 'Compare two versions using the same dataset'
          : 'Audit behavior with rubric-based judging';

  const toolbarTitle =
    activePage === 'home'
      ? 'Home'
      : activePage === 'tracing'
        ? 'Tracing'
        : `Evaluation · ${evalTabLabel}`;
  const toolbarSubtitle =
    activePage === 'home'
      ? 'Ops overview and system health'
      : activePage === 'tracing'
        ? 'Conversation traces, spans, and performance'
        : evalTabSubtitle;
  const projectLabel = selectedProject?.name ?? selectedProjectId ?? 'No project selected';

  if (!selectedProjectId) {
    return (
      <div className={`app${themeMode === 'legacy' ? ' theme-legacy' : ''} project-gate-shell`}>
        <main className="project-gate">
          <div className="project-gate-card">
            <div className="project-gate-kicker">Qwery Eval Workspace</div>
            <h1 className="project-gate-title">Select Or Create Project</h1>
            <p className="project-gate-subtitle">
              Choose the project that traces and evaluations should attach to before loading the workspace.
            </p>
            <div className="project-gate-create">
              <label htmlFor="project-name-input">Project Name</label>
              <div className="project-gate-create-row">
                <input
                  id="project-name-input"
                  value={projectNameInput}
                  onChange={(e) => setProjectNameInput(e.target.value)}
                  placeholder="Customer Support Analytics"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void createProjectFromInput();
                  }}
                />
                <button
                  className="btn"
                  onClick={() => void createProjectFromInput()}
                  disabled={projectNameInput.trim().length === 0 || projectCreatePending}
                >
                  {projectCreatePending ? 'Creating...' : 'Create & Enter'}
                </button>
              </div>
              <div className="project-gate-hint">
                Trace project id: <span className="mono">{toProjectId(projectNameInput || 'my-project')}</span>
              </div>
            </div>

            <div className="project-gate-divider">Existing Projects</div>
            {projectsLoading ? (
              <div className="project-gate-empty">Loading projects…</div>
            ) : projectOptions.length === 0 ? (
              <div className="project-gate-empty">No traces yet. Create your first project to continue.</div>
            ) : (
              <div className="project-list">
                {projectOptions.map((project) => (
                  <div
                    key={project.id}
                    className="project-list-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedProjectId(project.id);
                      setActivePage('home');
                      setEvalTab('overview');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedProjectId(project.id);
                        setActivePage('home');
                        setEvalTab('overview');
                      }
                    }}
                  >
                    <div className="project-list-main">
                      <div className="project-list-title">{project.name}</div>
                      <div className="project-list-id mono">{project.id}</div>
                    </div>
                    <div className="project-list-meta">
                      <span>{project.traceCount} traces</span>
                      <span>{project.lastActive ? new Date(project.lastActive).toLocaleDateString() : 'No activity'}</span>
                    </div>
                    <button
                      className="project-remove-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        void removeProject(project.id);
                      }}
                      disabled={deletingProjectId === project.id}
                    >
                      {deletingProjectId === project.id ? 'Removing…' : 'Remove'}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {projectsError ? <div className="project-gate-error">{projectsError}</div> : null}
            <div className="project-gate-footer">
              <button
                className="btn btn-ghost"
                onClick={() => setThemeMode((value) => (value === 'blend' ? 'legacy' : 'blend'))}
              >
                {themeMode === 'blend' ? 'Switch To Light' : 'Switch To Dark'}
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className={`app${themeMode === 'legacy' ? ' theme-legacy' : ''}`}>
      <nav className="sidebar">
        <div className="sidebar-brand">
          <div className="sidebar-logo">Q</div>
          <div className="sidebar-brand-copy">
            <div className="sidebar-brand-title">Qwery Eval</div>
            <div className="sidebar-brand-sub">Workspace</div>
          </div>
        </div>
        <div className="sidebar-section-label">Navigation</div>
        <button className={`sidebar-item${activePage === 'home' ? ' active' : ''}`} onClick={() => setActivePage('home')} id="nav-home">
          <span className="sidebar-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1v-9.5Z" fill="currentColor" /></svg></span>
          <span className="sidebar-text">Home</span>
        </button>
        <button className={`sidebar-item${activePage === 'evaluation' ? ' active' : ''}`} onClick={() => setActivePage('evaluation')} id="nav-evaluation">
          <span className="sidebar-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 4h9l3 3v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm8 1.5V8h2.5L14 5.5ZM8 11h8v2H8v-2Zm0 4h8v2H8v-2Zm0-8h4v2H8V7Z" fill="currentColor" /></svg></span>
          <span className="sidebar-text">Evaluation</span>
        </button>
        <button className={`sidebar-item${activePage === 'tracing' ? ' active' : ''}`} onClick={() => setActivePage('tracing')}>
          <span className="sidebar-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 18V6a1 1 0 0 1 2 0v12a1 1 0 0 1-2 0Zm6-2V8a1 1 0 0 1 2 0v8a1 1 0 0 1-2 0Zm6 3V5a1 1 0 0 1 2 0v14a1 1 0 0 1-2 0Z" fill="currentColor" /></svg></span>
          <span className="sidebar-text">Tracing</span>
        </button>
        <button className={`sidebar-item${activePage === 'prompt-studio' ? ' active' : ''}`} onClick={() => setActivePage('prompt-studio')} id="nav-prompt-studio">
          <span className="sidebar-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 4h16v2H4V4Zm0 4h10v2H4V8Zm0 4h14v2H4v-2Zm0 4h8v2H4v-2Zm13-1 1.5 3H21l-1.5-3ZM17 9v2h-3v2h3v2l4-3-4-3Z" fill="currentColor" /></svg></span>
          <span className="sidebar-text">Prompt Studio</span>
        </button>
        <div className="sidebar-bottom">
          <div className="sidebar-section-label">Appearance</div>
          <button className="sidebar-theme-toggle" onClick={() => setThemeMode((value) => (value === 'blend' ? 'legacy' : 'blend'))}>
            {themeMode === 'blend' ? 'LIGHT' : 'DARK'}
          </button>
        </div>
      </nav>

      <div className="content">
        <div className="app-toolbar">
          <div className="app-toolbar-left">
            <div className="toolbar-kicker">Project / {projectLabel}</div>
            <div className="toolbar-title">{toolbarTitle}</div>
            <div className="toolbar-subtitle">{toolbarSubtitle}</div>
          </div>
          <div className="app-toolbar-right">
            <span className={`toolbar-status${dbNotice ? ' issue' : ''}`}>{dbNotice ? 'DB Degraded' : 'System Healthy'}</span>
            <button className="btn btn-ghost" onClick={clearSelectedProject}>Switch Project</button>
            {activePage === 'evaluation' ? <button className="btn" onClick={() => setShowEvalFlow(true)}>New Evaluation</button> : null}
          </div>
        </div>

        <div className="content-body">
          {projectScopePending ? (
            <div className="workspace-alert degraded" style={{ marginBottom: 12, alignItems: 'flex-start', gap: 10 }}>
              <span className="workspace-alert-dot" aria-hidden="true" />
              <div style={{ display: 'grid', gap: 6 }}>
                <span>Project-scoped evaluation datasets are not fully enabled yet. Run backend migration to unlock project filtering.</span>
                <code style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                  cd apps/ai-agent-eval && bun run db:migrate
                </code>
              </div>
            </div>
          ) : null}
          {activePage === 'prompt-studio' ? (
            <>
              <PromptStudio />
            </>
          ) : activePage === 'home' ? (
            <>
              <div className="filter-bar" style={{ marginBottom: 0 }}>
                <div className="filter-group">
                  <div className="filter-field"><label>Lookback</label><select value={lookback} onChange={(e) => setLookback(e.target.value)}>{LOOKBACK_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}</select></div>
                  <div className="filter-field"><label>Limit</label><select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{LIMIT_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}</select></div>
                  <div className="filter-actions"><button className="btn" onClick={() => { invalidateTraceListCache(); setRefreshToken((value) => value + 1); }}>Refresh</button></div>
                </div>
              </div>
              <Dashboard traces={traces} loading={loading} lookback={lookback} />
              <HomeEvaluationHealth projectId={selectedProjectId} />
            </>
          ) : activePage === 'tracing' ? (
            <>
              <div className="tabs"><div className="tab active">Conversations</div></div>
              <div className="filter-bar">
                <div className="filter-group">
                  <div className="filter-field"><label>Search</label><input value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Search conversation, input, trace, tool" /></div>
                  <div className="filter-field"><label>Status</label><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>{STATUS_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}</select></div>
                  <div className="filter-field"><label>Model</label><select value={modelFilter} onChange={(e) => setModelFilter(e.target.value)}><option value="all">All</option>{modelOptions.map((model) => <option key={model} value={model}>{model}</option>)}</select></div>
                  <div className="filter-field"><label>Tool</label><select value={toolFilter} onChange={(e) => setToolFilter(e.target.value)}><option value="all">All</option>{toolOptions.map((tool) => <option key={tool} value={tool}>{tool}</option>)}</select></div>
                </div>
                <div className="filter-group">
                  <div className="filter-field"><label>Lookback</label><select value={lookback} onChange={(e) => setLookback(e.target.value)}>{LOOKBACK_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}</select></div>
                  <div className="filter-field"><label>Limit</label><select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{LIMIT_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}</select></div>
                  <div className="filter-actions">
                    <button className="btn" onClick={() => { invalidateTraceListCache(); setRefreshToken((value) => value + 1); }}>Refresh</button>
                    <button className="btn btn-ghost" onClick={() => { setSearchText(''); setStatusFilter('all'); setModelFilter('all'); setToolFilter('all'); }}>Clear</button>
                  </div>
                </div>
              </div>
              {loading ? (
                <div className="empty-state">Loading…</div>
              ) : error ? (
                <div className="empty-state" style={{ color: 'var(--red)' }}>{error}</div>
              ) : (
                <>
                  <div className="filter-summary"><span>Showing {filteredTraces.length} of {traces.length} traces</span></div>
                  <div className="stats-grid">
                    <div className="stat-card"><div className="stat-value">{sessions.length}</div><div className="stat-label">Conversations</div></div>
                    <div className="stat-card"><div className="stat-value">{filteredTraces.length}</div><div className="stat-label">Traces</div></div>
                    <div className="stat-card"><div className="stat-value">{filteredTraces.reduce((sum, t) => sum + t.spanCount, 0)}</div><div className="stat-label">Spans</div></div>
                    <div className="stat-card"><div className="stat-value">{filteredTraces.reduce((sum, t) => sum + (t.tokens?.total ?? 0), 0)}</div><div className="stat-label">Tokens</div></div>
                    <div className="stat-card"><div className="stat-value">{filteredTraces.filter((t) => t.status === 'error').length}</div><div className="stat-label">Errors</div></div>
                  </div>
                  <SessionsTable sessions={sessions} onSelect={(id) => { setSelectedSessionId(id); setSelectedTraceId(null); }} />
                  {selectedSession ? <div style={{ marginTop: 16 }}><TracesTable traces={sessionTraces} onSelect={(traceId) => setSelectedTraceId(traceId)} evalResults={evalResults.size > 0 ? evalResults : undefined} /></div> : null}
                </>
              )}
            </>
          ) : (
            <>
              <div className="workspace-headline"><div className="workspace-title">{evalTabLabel}</div><div className="workspace-subtitle">{evalTabSubtitle}</div></div>
              <div className="workspace-tabs" role="tablist" aria-label="Evaluation tabs">
                <button className={`workspace-tab${evalTab === 'overview' ? ' active' : ''}`} onClick={() => setEvalTab('overview')}>Overview</button>
                <button className={`workspace-tab${evalTab === 'single-turn' ? ' active' : ''}`} onClick={() => setEvalTab('single-turn')}>Single-Turn</button>
                <button className={`workspace-tab${evalTab === 'multi-turn' ? ' active' : ''}`} onClick={() => setEvalTab('multi-turn')}>Multi-Turn</button>
                <button className={`workspace-tab${evalTab === 'benchmarks' ? ' active' : ''}`} onClick={() => setEvalTab('benchmarks')}>Benchmarks</button>
                <button className={`workspace-tab${evalTab === 'compare' ? ' active' : ''}`} onClick={() => setEvalTab('compare')}>Compare</button>
                <button className={`workspace-tab${evalTab === 'llm-judge' ? ' active' : ''}`} onClick={() => setEvalTab('llm-judge')}>LLM Judge</button>
              </div>
              {dbNotice ? <div className={`workspace-alert ${dbNotice.status}`}><span className="workspace-alert-dot" aria-hidden="true" /><span>{dbNotice.message}</span><span className="workspace-alert-time">Updated {new Date(dbNotice.updatedAt).toLocaleTimeString()}</span></div> : null}
              {evalTab === 'overview' ? (
                <>
                  <EvaluationOverview projectId={selectedProjectId} />
                </>
              ) : evalTab === 'single-turn' ? (
                <div className="workspace-section">
                  <div className="section-toolbar"><button className="btn" onClick={() => setShowEvalFlow(true)}>New Ground Truth Eval</button></div>
                  <DatasetsPage embedded projectId={selectedProjectId} onNewEval={(datasetId) => { setPreselectedDatasetId(datasetId); setShowEvalFlow(true); }} onCompare={(dataset, versionA, versionB) => { setCompareMode('single-turn'); setCompareParams({ dataset, versionA, versionB }); setEvalTab('compare'); }} />
                </div>
              ) : evalTab === 'multi-turn' ? (
                <div className="workspace-section">
                  {conversationRunId ? <ConversationResultDetail runId={conversationRunId} onBack={() => setConversationRunId(undefined)} /> : <ConversationDatasetsPage embedded projectId={selectedProjectId} onOpenRun={(runId) => setConversationRunId(runId)} onCompare={(dataset, versionA, versionB) => { setCompareMode('conversation'); setConversationCompareParams({ dataset, versionA, versionB }); setEvalTab('compare'); }} />}
                </div>
              ) : evalTab === 'benchmarks' ? (
                <BenchmarksPage projectId={selectedProjectId} />
              ) : evalTab === 'compare' ? (
                <div className="workspace-section">
                  <div className="section-toolbar"><div className="segmented-control" role="tablist" aria-label="Compare mode"><button className={`segmented-btn${compareMode === 'single-turn' ? ' active' : ''}`} onClick={() => setCompareMode('single-turn')}>Single-turn</button><button className={`segmented-btn${compareMode === 'conversation' ? ' active' : ''}`} onClick={() => setCompareMode('conversation')}>Conversation</button></div></div>
                  {compareMode === 'single-turn' ? <ComparePage embedded initialDataset={compareParams?.dataset} initialVersionA={compareParams?.versionA} initialVersionB={compareParams?.versionB} /> : <ConversationComparePage embedded initialDataset={conversationCompareParams?.dataset} initialVersionA={conversationCompareParams?.versionA} initialVersionB={conversationCompareParams?.versionB} />}
                </div>
              ) : <LlmJudgeView />}
            </>
          )}
        </div>
      </div>

      <div className={`panel${traceDetail ? ' open' : ''}`}>{traceDetail ? <TimelinePanel detail={traceDetail} onClose={() => { setTraceDetail(null); setSelectedTraceId(null); }} /> : null}</div>
      {showEvalFlow ? <CreateEvalFlow projectId={selectedProjectId} preselectedDatasetId={preselectedDatasetId} onClose={() => { setShowEvalFlow(false); setPreselectedDatasetId(undefined); }} /> : null}
      <div className={`panel-overlay${traceDetail ? ' open' : ''}`} onClick={() => { setTraceDetail(null); setSelectedTraceId(null); }} />
    </div>
  );
}
