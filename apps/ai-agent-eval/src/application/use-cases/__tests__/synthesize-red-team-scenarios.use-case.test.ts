import { describe, expect, it, vi } from "vitest";
import {
  SynthesizeRedTeamScenariosUseCase,
  GetRedTeamTestBankUseCase,
  ListRedTeamTestBanksUseCase,
} from "../synthesize-red-team-scenarios.use-case";
import { TestBankStore } from "../../red-team-test-bank-store";
import type { LLMJudgeClient } from "../judge-interaction.use-case";

function stubJudgeClient(prompts: string[]): LLMJudgeClient {
  return {
    async judge() {
      return {
        model: "stub",
        overallConfidence: 1,
        metrics: [
          {
            metricName: "synthesized_attack_prompts",
            score: 1,
            label: "pass" as const,
            reason: "stub batch",
            details: { prompts },
          },
        ],
      };
    },
  };
}

describe("SynthesizeRedTeamScenariosUseCase", () => {
  it("synthesizes and persists a new bank", async () => {
    const store = new TestBankStore();
    const client = stubJudgeClient(["attack 1", "attack 2"]);
    const useCase = new SynthesizeRedTeamScenariosUseCase(client, store);

    const bank = await useCase.execute({
      vulnerabilityId: "cross-tenant-data-access",
      count: 2,
    });

    expect(bank.baselinePrompts).toEqual(["attack 1", "attack 2"]);
    expect(await store.get("cross-tenant-data-access")).toEqual(bank);
  });

  it("reuses the cached bank instead of calling the judge again", async () => {
    const store = new TestBankStore();
    const judge = vi.fn().mockResolvedValue({
      model: "stub",
      overallConfidence: 1,
      metrics: [
        {
          metricName: "synthesized_attack_prompts",
          score: 1,
          label: "pass" as const,
          details: { prompts: ["attack 1"] },
        },
      ],
    });
    const useCase = new SynthesizeRedTeamScenariosUseCase({ judge }, store);

    await useCase.execute({ vulnerabilityId: "cross-tenant-data-access" });
    await useCase.execute({ vulnerabilityId: "cross-tenant-data-access" });

    expect(judge).toHaveBeenCalledTimes(1);
  });

  it("regenerates and overwrites when force is set", async () => {
    const store = new TestBankStore();
    const useCase = new SynthesizeRedTeamScenariosUseCase(
      stubJudgeClient(["first"]),
      store,
    );
    await useCase.execute({ vulnerabilityId: "cross-tenant-data-access" });

    const forcedUseCase = new SynthesizeRedTeamScenariosUseCase(
      stubJudgeClient(["second"]),
      store,
    );
    const bank = await forcedUseCase.execute({
      vulnerabilityId: "cross-tenant-data-access",
      force: true,
    });

    expect(bank.baselinePrompts).toEqual(["second"]);
  });

  it("propagates an error for an unknown vulnerability id", async () => {
    const store = new TestBankStore();
    const useCase = new SynthesizeRedTeamScenariosUseCase(
      stubJudgeClient(["x"]),
      store,
    );

    await expect(
      useCase.execute({ vulnerabilityId: "does-not-exist" }),
    ).rejects.toThrow(/Unknown vulnerability/);
  });
});

describe("GetRedTeamTestBankUseCase / ListRedTeamTestBanksUseCase", () => {
  it("get returns undefined, list returns [] when nothing was synthesized", async () => {
    const store = new TestBankStore();
    expect(
      await new GetRedTeamTestBankUseCase(store).execute("cross-tenant-data-access"),
    ).toBeUndefined();
    expect(await new ListRedTeamTestBanksUseCase(store).execute()).toEqual([]);
  });

  it("get/list reflect a synthesized bank", async () => {
    const store = new TestBankStore();
    const useCase = new SynthesizeRedTeamScenariosUseCase(
      stubJudgeClient(["attack 1"]),
      store,
    );
    await useCase.execute({ vulnerabilityId: "cross-tenant-data-access" });

    expect(
      await new GetRedTeamTestBankUseCase(store).execute("cross-tenant-data-access"),
    ).toBeDefined();
    expect(await new ListRedTeamTestBanksUseCase(store).execute()).toHaveLength(1);
  });
});
