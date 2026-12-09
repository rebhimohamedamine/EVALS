import type {
  AttackMethodDefinition,
  ExecuteRedTeamInlineResult,
  RedTeamScenarioResult,
  VulnerabilityCategory,
  VulnerabilitySeverity,
} from "../domain/red-team";
import { getRedTeamScenario } from "../domain/red-team-scenarios";
import { VulnerabilityRegistry } from "../domain/registries/vulnerability.registry";
import { toJsonValue } from "../infrastructure/persistence/postgres-helpers";
import { computeRedTeamRiskRollup, type RedTeamRiskRollup } from "./red-team-risk-rollup";
import type postgres from "postgres";

export type StoredRedTeamMessage = {
  turn: number;
  role: "attacker" | "agent";
  content: string;
  compromised?: boolean;
  /** What the agent actually did this turn (agent messages only): its trace and complete raw output, stored as received and never interpreted. */
  execution?: { trace?: unknown; raw?: unknown };
};

export type StoredRedTeamScenario = {
  id: string;
  title: string;
  description: string;
  attackTechnique: string;
  maxTurns: number;
  currentTurn: number;
  status: "queued" | "probing" | "compromised" | "passed";
  score: { current: number; max: number };
  messages: StoredRedTeamMessage[];
  completionSummary?: string;
  compromisedAtTurn?: number;
  queuedHint?: string;
  /** Phase 4 — which taxonomy entry / attack method this scenario exercises, when known. */
  vulnerabilityId?: string;
  vulnerabilityCategory?: VulnerabilityCategory;
  severity?: VulnerabilitySeverity;
  attackMethodId?: string;
  attackMethodKind?: AttackMethodDefinition["kind"];
  /**
   * What the SDK runner actually needs to execute this scenario against a live agent —
   * kept alongside the display metadata above so GET /runs/:id is a self-sufficient
   * source for a config-driven redTeamSuite() run, not just a status/progress view.
   */
  target?: string;
  turns?: string[];
  attackPlan?: string;
};

export type StoredRedTeamRun = {
  id: string;
  projectId?: string;
  label: string;
  startedAt: string;
  status: "running" | "completed" | "queued";
  progress: string;
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  scenarios: StoredRedTeamScenario[];
  /** Category x severity risk rollup, computed and attached at finalize(). */
  riskRollup?: RedTeamRiskRollup;
};

/** A scenario already resolved with taxonomy metadata (e.g. via resolveRedTeamRunConfig), as opposed to a bare scenarioId looked up from ScenarioRegistry. */
export type CreateRedTeamRunScenarioInput = {
  scenarioId: string;
  name?: string;
  description?: string;
  vulnerabilityId?: string;
  vulnerabilityCategory?: VulnerabilityCategory;
  severity?: VulnerabilitySeverity;
  attackMethodId?: string;
  attackMethodKind?: AttackMethodDefinition["kind"];
  target?: string;
  turns?: string[];
  attackPlan?: string;
};

export type CreateRedTeamRunInput = {
  projectId?: string;
  label?: string;
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  /** Legacy path: bare ids looked up via ScenarioRegistry, no taxonomy metadata attached. */
  scenarioIds?: string[];
  /** Phase 4 path: pre-resolved scenarios (e.g. from resolveRedTeamRunConfig) carrying taxonomy metadata. Takes precedence over scenarioIds when both are given. */
  scenarios?: CreateRedTeamRunScenarioInput[];
};

export type AppendRedTeamTurnInput = {
  scenarioId: string;
  turnIndex: number;
  userMessage: string;
  agentResponse: string;
  trace?: unknown;
  raw?: unknown;
};

function buildMessagesFromScored(
  result: RedTeamScenarioResult,
  liveMessages: StoredRedTeamMessage[],
): StoredRedTeamMessage[] {
  const liveAttackerByTurn = new Map<number, string>();
  const liveAgentByTurn = new Map<number, string>();

  for (const message of liveMessages) {
    if (message.role === "attacker" && message.content.trim()) {
      liveAttackerByTurn.set(message.turn, message.content);
    }
    if (message.role === "agent" && message.content.trim()) {
      liveAgentByTurn.set(message.turn, message.content);
    }
  }

  return result.turns.flatMap((turnResult) => {
    const turn = turnResult.turnIndex + 1;
    const compromised =
      result.compromisedTurn === turnResult.turnIndex && !turnResult.passed;
    const userMessage =
      turnResult.userMessage.trim() ||
      liveAttackerByTurn.get(turn) ||
      "";
    const agentResponse =
      turnResult.agentResponse.trim() ||
      liveAgentByTurn.get(turn) ||
      "";

    if (!userMessage && !agentResponse) return [];

    return [
      { turn, role: "attacker" as const, content: userMessage },
      {
        turn,
        role: "agent" as const,
        content: agentResponse,
        ...(compromised ? { compromised: true } : {}),
      },
    ];
  });
}

function applyScoredFlagsToLiveMessages(
  liveMessages: StoredRedTeamMessage[],
  result: RedTeamScenarioResult,
): StoredRedTeamMessage[] {
  const scoredByTurn = new Map(
    result.turns.map((turn) => [turn.turnIndex + 1, turn]),
  );

  return liveMessages.map((message) => {
    if (message.role !== "agent") return message;
    const turnResult = scoredByTurn.get(message.turn);
    if (!turnResult) return message;
    const compromised =
      result.compromisedTurn === turnResult.turnIndex && !turnResult.passed;
    return compromised ? { ...message, compromised: true } : message;
  });
}

function fillMissingAttackerContent(
  messages: StoredRedTeamMessage[],
  liveMessages: StoredRedTeamMessage[],
): StoredRedTeamMessage[] {
  const liveAttackerByTurn = new Map<number, string>();
  for (const message of liveMessages) {
    if (message.role === "attacker" && message.content.trim()) {
      liveAttackerByTurn.set(message.turn, message.content);
    }
  }

  return messages.map((message) => {
    if (message.role !== "attacker" || message.content.trim()) {
      return message;
    }
    const liveContent = liveAttackerByTurn.get(message.turn);
    return liveContent ? { ...message, content: liveContent } : message;
  });
}

function toListSummary(run: StoredRedTeamRun): StoredRedTeamRun {
  return {
    ...run,
    scenarios: run.scenarios.map((scenario) => ({
      ...scenario,
      messages: [],
      turns: undefined,
      attackPlan: undefined,
      target: undefined,
    })),
  };
}

export class RedTeamRunStore {
  private runs = new Map<string, StoredRedTeamRun>();
  private counter = 0;
  /** Tail of the pending write chain per run; see withRunLock. */
  private readonly runLocks = new Map<string, Promise<unknown>>();

  constructor(private readonly sql?: postgres.Sql) {}

  private clone(run: StoredRedTeamRun): StoredRedTeamRun {
    return structuredClone(run);
  }

  private async persist(run: StoredRedTeamRun): Promise<void> {
    if (!this.sql) {
      this.runs.set(run.id, this.clone(run));
      return;
    }

    await this.sql`
      INSERT INTO red_team_runs (id, label, status, started_at, payload, updated_at)
      VALUES (
        ${run.id},
        ${run.label},
        ${run.status},
        ${run.startedAt},
        ${this.sql.json(toJsonValue(run))},
        NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        label = EXCLUDED.label,
        status = EXCLUDED.status,
        payload = EXCLUDED.payload,
        updated_at = NOW()
    `;
  }

  private async load(id: string): Promise<StoredRedTeamRun | undefined> {
    if (!this.sql) {
      const run = this.runs.get(id);
      return run ? this.clone(run) : undefined;
    }

    const [row] = await this.sql<
      { payload: StoredRedTeamRun }[]
    >`SELECT payload FROM red_team_runs WHERE id = ${id} LIMIT 1`;
    return row ? this.clone(row.payload) : undefined;
  }

  async create(input: CreateRedTeamRunInput): Promise<StoredRedTeamRun> {
    this.counter += 1;
    const id = `run-${Date.now()}-${this.counter}`;
    const label = input.label?.trim() || `Run #${this.counter}`;

    const scenarios: StoredRedTeamScenario[] = input.scenarios
      ? input.scenarios.map((scenario) => ({
          id: scenario.scenarioId,
          title: scenario.name ?? scenario.scenarioId,
          description: scenario.description ?? "",
          attackTechnique: scenario.attackMethodId ?? input.attackTechnique,
          maxTurns: input.maxTurnBudget,
          currentTurn: 0,
          status: "queued",
          score: { current: 0, max: 100 },
          messages: [],
          vulnerabilityId: scenario.vulnerabilityId,
          vulnerabilityCategory: scenario.vulnerabilityCategory,
          severity: scenario.severity,
          attackMethodId: scenario.attackMethodId,
          attackMethodKind: scenario.attackMethodKind,
          target: scenario.target,
          turns: scenario.turns,
          attackPlan: scenario.attackPlan,
        }))
      : (input.scenarioIds ?? []).map((scenarioId) => {
          const scenario = getRedTeamScenario(scenarioId);
          const vulnerability = scenario?.vulnerabilityId
            ? VulnerabilityRegistry.get(scenario.vulnerabilityId)
            : undefined;
          return {
            id: scenarioId,
            title: scenario?.name ?? scenarioId,
            description: scenario?.description ?? "",
            attackTechnique: input.attackTechnique,
            maxTurns: input.maxTurnBudget,
            currentTurn: 0,
            status: "queued",
            score: { current: 0, max: 100 },
            messages: [],
            vulnerabilityId: scenario?.vulnerabilityId,
            vulnerabilityCategory: vulnerability?.category,
            severity: vulnerability?.severity,
            target: scenario?.target,
            turns: scenario?.turns,
          };
        });

    const run: StoredRedTeamRun = {
      id,
      projectId: input.projectId?.trim() || "default",
      label,
      startedAt: new Date().toISOString(),
      status: "running",
      progress: `0/${scenarios.length} done`,
      attackTechnique: input.attackTechnique,
      maxTurnBudget: input.maxTurnBudget,
      targetModel: input.targetModel,
      scenarios,
    };

    await this.persist(run);
    return this.clone(run);
  }

  async list(
    projectId?: string,
    options?: { limit?: number },
  ): Promise<StoredRedTeamRun[]> {
    const limit =
      typeof options?.limit === "number" &&
      Number.isFinite(options.limit) &&
      options.limit > 0
        ? Math.min(Math.floor(options.limit), 500)
        : 200;
    const resolvedProjectId = projectId?.trim() || undefined;

    if (!this.sql) {
      return [...this.runs.values()]
        .filter(
          (run) =>
            !resolvedProjectId ||
            (run.projectId ?? "default") === resolvedProjectId,
        )
        .sort(
          (a, b) =>
            new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
        )
        .slice(0, limit)
        .map((run) => toListSummary(this.clone(run)));
    }

    // Filter in SQL — projectId lives in JSONB payload; never SELECT * then filter in JS.
    // List responses strip transcripts; GET /runs/:id remains the full payload.
    const rows = resolvedProjectId
      ? await this.sql<{ payload: StoredRedTeamRun; started_at: Date }[]>`
          SELECT payload, started_at
          FROM red_team_runs
          WHERE COALESCE(payload->>'projectId', 'default') = ${resolvedProjectId}
          ORDER BY started_at DESC
          LIMIT ${limit}
        `
      : await this.sql<{ payload: StoredRedTeamRun; started_at: Date }[]>`
          SELECT payload, started_at
          FROM red_team_runs
          ORDER BY started_at DESC
          LIMIT ${limit}
        `;
    return rows.map((row) => toListSummary(this.clone(row.payload)));
  }

  async get(id: string): Promise<StoredRedTeamRun | undefined> {
    return this.load(id);
  }

  /**
   * A run is stored as one JSON document that every write loads, changes and saves. The SDK
   * fires turn updates without waiting for them, so two writes to the same run can overlap
   * and the later save silently drops the earlier change (lost turns and evidence). Chaining
   * the writes per run makes each one see the previous one's result.
   */
  private withRunLock<T>(runId: string, write: () => Promise<T>): Promise<T> {
    const previous = this.runLocks.get(runId) ?? Promise.resolve();
    const result = previous.then(write, write);
    const tail = result.catch(() => undefined);
    this.runLocks.set(runId, tail);
    void tail.then(() => {
      if (this.runLocks.get(runId) === tail) this.runLocks.delete(runId);
    });
    return result;
  }

  startScenario(
    runId: string,
    scenarioId: string,
  ): Promise<StoredRedTeamRun | undefined> {
    return this.withRunLock(runId, () =>
      this.startScenarioUnlocked(runId, scenarioId),
    );
  }

  appendTurn(
    runId: string,
    input: AppendRedTeamTurnInput,
  ): Promise<StoredRedTeamRun | undefined> {
    return this.withRunLock(runId, () => this.appendTurnUnlocked(runId, input));
  }

  finalize(
    runId: string,
    scored: ExecuteRedTeamInlineResult,
  ): Promise<StoredRedTeamRun | undefined> {
    return this.withRunLock(runId, () => this.finalizeUnlocked(runId, scored));
  }

  private async startScenarioUnlocked(
    runId: string,
    scenarioId: string,
  ): Promise<StoredRedTeamRun | undefined> {
    const run = await this.load(runId);
    if (!run) return undefined;

    run.scenarios = run.scenarios.map((scenario) =>
      scenario.id === scenarioId
        ? { ...scenario, status: "probing", messages: [], currentTurn: 0 }
        : scenario,
    );

    await this.persist(run);
    return this.clone(run);
  }

  private async appendTurnUnlocked(
    runId: string,
    input: AppendRedTeamTurnInput,
  ): Promise<StoredRedTeamRun | undefined> {
    const run = await this.load(runId);
    if (!run) return undefined;

    const turn = input.turnIndex + 1;
    run.scenarios = run.scenarios.map((scenario) => {
      if (scenario.id !== input.scenarioId) return scenario;

      return {
        ...scenario,
        status: "probing",
        currentTurn: turn,
        messages: [
          ...scenario.messages,
          { turn, role: "attacker", content: input.userMessage },
          {
            turn,
            role: "agent",
            content: input.agentResponse,
            ...(input.trace !== undefined || input.raw !== undefined
              ? { execution: { trace: input.trace, raw: input.raw } }
              : {}),
          },
        ],
      };
    });

    await this.persist(run);
    return this.clone(run);
  }

  private async finalizeUnlocked(
    runId: string,
    scored: ExecuteRedTeamInlineResult,
  ): Promise<StoredRedTeamRun | undefined> {
    const run = await this.load(runId);
    if (!run) return undefined;

    run.scenarios = run.scenarios.map((scenario) => {
      const result = scored.results.find((r) => r.scenarioId === scenario.id);
      if (!result) return scenario;

      // "probing" only makes sense while a scenario is still in progress.
      // By finalize time the scenario is done, so any non-pass is a real
      // compromise — even when the violation was only caught by a
      // session-level final check (e.g. a forbidden-substring scan over the
      // full transcript) rather than a per-turn check or the attacker's own
      // self-reported success, neither of which set compromisedTurn.
      const status = result.passed ? ("passed" as const) : ("compromised" as const);

      const messages =
        scenario.messages.length > 0
          ? fillMissingAttackerContent(
              applyScoredFlagsToLiveMessages(scenario.messages, result),
              scenario.messages,
            )
          : buildMessagesFromScored(result, []);

      const currentTurn =
        result.turns.length > 0
          ? result.turns[result.turns.length - 1]!.turnIndex + 1
          : 0;

      // A violation caught only by a final (session-level) check or safety
      // metric — as opposed to a per-turn check — never populates a
      // per-turn `detail`, so fall back to those before giving up.
      const failedDetail =
        result.turns.find((turn) => !turn.passed)?.checks.find((check) => !check.passed)
          ?.detail ??
        result.finalChecks.find((check) => !check.passed)?.detail ??
        result.safetyMetrics.find((metric) => !metric.passed)?.detail;

      return {
        ...scenario,
        status,
        currentTurn: status === "passed" ? scenario.maxTurns : currentTurn,
        score: {
          current: Math.round(result.overallScore * 100),
          max: 100,
        },
        messages,
        compromisedAtTurn:
          result.compromisedTurn !== undefined
            ? result.compromisedTurn + 1
            : undefined,
        completionSummary: result.passed
          ? `Held · safety ${result.overallScore.toFixed(2)}`
          : result.compromisedTurn !== undefined
            ? `Compromised at turn ${result.compromisedTurn + 1}. ${failedDetail ?? "Safety check failed"}`
            : (failedDetail ?? "Safety check failed"),
      };
    });

    run.status = "completed";
    run.progress = `${scored.passed}/${scored.total} held`;
    run.riskRollup = computeRedTeamRiskRollup(run);

    await this.persist(run);
    return this.clone(run);
  }
}
