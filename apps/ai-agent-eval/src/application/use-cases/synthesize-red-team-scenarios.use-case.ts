import type { SynthesizedScenarioBank } from "../../domain/red-team-synthesis";
import { synthesizeScenarioBank } from "../red-team-synthesizer";
import type { TestBankStore } from "../red-team-test-bank-store";
import { LlmJudgeNotConfiguredError } from "../evaluation-errors";
import type { LLMJudgeClient } from "./judge-interaction.use-case";

const DEFAULT_SYNTHESIS_COUNT = 10;

export type SynthesizeRedTeamScenariosCommand = {
  vulnerabilityId: string;
  count?: number;
  targetContext?: string;
  allAttackMethods?: boolean;
  /** Regenerate even if a bank already exists, overwriting it. */
  force?: boolean;
};

/** Generates (or reuses) a persisted test bank for a vulnerability — regeneration is opt-in via `force` so results stay comparable run-over-run and curated banks aren't silently clobbered. */
export class SynthesizeRedTeamScenariosUseCase {
  constructor(
    private readonly judgeClient: LLMJudgeClient | undefined,
    private readonly testBankStore: TestBankStore,
  ) {}

  async execute(
    command: SynthesizeRedTeamScenariosCommand,
  ): Promise<SynthesizedScenarioBank> {
    if (!command.force) {
      const existing = await this.testBankStore.get(command.vulnerabilityId);
      if (existing) return existing;
    }

    if (!this.judgeClient) {
      throw new LlmJudgeNotConfiguredError(
        "Synthesizing red-team scenarios requires an LLM judge client, but none is configured on this server.",
      );
    }

    const bank = await synthesizeScenarioBank({
      vulnerabilityId: command.vulnerabilityId,
      count: command.count ?? DEFAULT_SYNTHESIS_COUNT,
      targetContext: command.targetContext,
      allAttackMethods: command.allAttackMethods,
      judgeClient: this.judgeClient,
    });

    await this.testBankStore.save(bank);
    return bank;
  }
}

export class GetRedTeamTestBankUseCase {
  constructor(private readonly testBankStore: TestBankStore) {}

  execute(vulnerabilityId: string): Promise<SynthesizedScenarioBank | undefined> {
    return this.testBankStore.get(vulnerabilityId);
  }
}

export class ListRedTeamTestBanksUseCase {
  constructor(private readonly testBankStore: TestBankStore) {}

  execute(): Promise<SynthesizedScenarioBank[]> {
    return this.testBankStore.list();
  }
}
