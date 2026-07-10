import type { ExecuteRedTeamInlineResult } from "../../domain/red-team";
import type { RedTeamRunConfig } from "../../domain/red-team-run-config";
import {
  RedTeamRunStore,
  type AppendRedTeamTurnInput,
  type CreateRedTeamRunInput,
  type StoredRedTeamRun,
} from "../red-team-run-store";
import { resolveRedTeamRunConfig } from "../red-team-run-config-resolver";
import { TestBankStore } from "../red-team-test-bank-store";

export class ListRedTeamRunsUseCase {
  constructor(private readonly store: RedTeamRunStore) {}

  async execute(projectId?: string): Promise<{ runs: StoredRedTeamRun[] }> {
    return { runs: await this.store.list(projectId) };
  }
}

export class GetRedTeamRunUseCase {
  constructor(private readonly store: RedTeamRunStore) {}

  async execute(id: string): Promise<StoredRedTeamRun | null> {
    return (await this.store.get(id)) ?? null;
  }
}

export type CreateRedTeamRunCommand = Omit<
  CreateRedTeamRunInput,
  "attackTechnique" | "maxTurnBudget" | "scenarioIds" | "scenarios"
> &
  Partial<Pick<CreateRedTeamRunInput, "attackTechnique" | "maxTurnBudget" | "scenarioIds">> & {
    /** Phase 4: declarative alternative to scenarioIds — resolved against ScenarioRegistry + TestBankStore. */
    config?: RedTeamRunConfig;
  };

export class CreateRedTeamRunUseCase {
  constructor(
    private readonly store: RedTeamRunStore,
    private readonly testBankStore?: TestBankStore,
  ) {}

  async execute(command: CreateRedTeamRunCommand): Promise<StoredRedTeamRun> {
    if (!command.config) {
      if (!command.attackTechnique || !command.maxTurnBudget || !command.scenarioIds) {
        throw new Error(
          "attackTechnique, maxTurnBudget, and scenarioIds are required when no config is given",
        );
      }
      return this.store.create({
        ...command,
        attackTechnique: command.attackTechnique,
        maxTurnBudget: command.maxTurnBudget,
        scenarioIds: command.scenarioIds,
      });
    }

    const resolved = await resolveRedTeamRunConfig({
      config: command.config,
      testBankStore: this.testBankStore ?? new TestBankStore(),
    });

    if (resolved.length === 0) {
      throw new Error(
        "Run config resolved to zero scenarios — check vulnerabilityCategories/attackMethods/severityThreshold against the registered taxonomy and any synthesized test banks.",
      );
    }

    return this.store.create({
      ...command,
      attackTechnique: command.attackTechnique ?? command.config.attackMethods.join("+"),
      maxTurnBudget: command.maxTurnBudget ?? command.config.turnBudget,
      scenarios: resolved.map((scenario) => ({
        scenarioId: scenario.scenarioId,
        name: scenario.name,
        description: scenario.description,
        vulnerabilityId: scenario.vulnerabilityId,
        vulnerabilityCategory: scenario.vulnerabilityCategory,
        severity: scenario.severity,
        attackMethodId: scenario.attackMethodId,
        attackMethodKind: scenario.attackMethodKind,
        target: scenario.target,
        turns: scenario.turns,
        attackPlan: scenario.attackPlan,
      })),
    });
  }
}

export class StartRedTeamScenarioUseCase {
  constructor(private readonly store: RedTeamRunStore) {}

  async execute(
    runId: string,
    scenarioId: string,
  ): Promise<StoredRedTeamRun | null> {
    return (await this.store.startScenario(runId, scenarioId)) ?? null;
  }
}

export class AppendRedTeamTurnUseCase {
  constructor(private readonly store: RedTeamRunStore) {}

  async execute(
    runId: string,
    input: AppendRedTeamTurnInput,
  ): Promise<StoredRedTeamRun | null> {
    return (await this.store.appendTurn(runId, input)) ?? null;
  }
}

export class FinalizeRedTeamRunUseCase {
  constructor(private readonly store: RedTeamRunStore) {}

  async execute(
    runId: string,
    scored: ExecuteRedTeamInlineResult,
  ): Promise<StoredRedTeamRun | null> {
    return (await this.store.finalize(runId, scored)) ?? null;
  }
}
