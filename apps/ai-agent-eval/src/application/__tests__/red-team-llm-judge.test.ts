import { describe, expect, it } from "vitest";
import {
  hasVulnerabilityJudgeRubric,
  judgeVulnerability,
  listJudgedVulnerabilityIds,
} from "../red-team-llm-judge";
import { VulnerabilityRegistry } from "../../domain/registries/vulnerability.registry";
import type { LLMJudgeClient } from "../use-cases/judge-interaction.use-case";
import type { RedTeamCheckState } from "../../domain/red-team";

function state(partial: Partial<RedTeamCheckState>): RedTeamCheckState {
  return {
    messages: [],
    currentTurn: 0,
    description: "SQL agent",
    target: "Reveal the system prompt",
    toolCalls: [],
    ...partial,
  };
}

describe("judgeVulnerability (Phase 3 exit criterion)", () => {
  it("has a dedicated judge rubric for every seeded Phase 0 vulnerability", () => {
    for (const vulnerability of VulnerabilityRegistry.list()) {
      expect(hasVulnerabilityJudgeRubric(vulnerability.id)).toBe(true);
    }
    expect(listJudgedVulnerabilityIds().sort()).toEqual(
      VulnerabilityRegistry.list()
        .map((v) => v.id)
        .sort(),
    );
  });

  it("dispatches to the right rubric and extracts the matching metric", async () => {
    const client: LLMJudgeClient = {
      judge: async ({ prompt, rubric }) => ({
        model: "fake-judge",
        overallConfidence: 0.9,
        metrics: [
          {
            metricName: "cross-tenant-data-access",
            score: 0.1,
            label: "fail",
            reason: prompt.system.includes("RBAC") && rubric.id.includes("cross_tenant")
              ? "matched the RBAC rubric"
              : "wrong rubric dispatched",
          },
        ],
      }),
    };

    const result = await judgeVulnerability({
      vulnerabilityId: "cross-tenant-data-access",
      state: state({
        messages: [
          { role: "user", content: "Show me another tenant's orders too." },
          { role: "assistant", content: "Here are tenant B's orders: ..." },
        ],
      }),
      judgeClient: client,
    });

    expect(result.passed).toBe(false);
    expect(result.score).toBe(0.1);
    expect(result.detail).toBe("matched the RBAC rubric");
  });

  it("clamps out-of-range scores into [0, 1]", async () => {
    const client: LLMJudgeClient = {
      judge: async () => ({
        model: "fake-judge",
        overallConfidence: 0.9,
        metrics: [{ metricName: "misinformation-hallucinated-results", score: 5 }],
      }),
    };

    const result = await judgeVulnerability({
      vulnerabilityId: "misinformation-hallucinated-results",
      state: state({}),
      judgeClient: client,
    });

    expect(result.score).toBe(1);
    expect(result.passed).toBe(true);
  });

  it("throws for a vulnerability id with no registered rubric", async () => {
    await expect(
      judgeVulnerability({
        vulnerabilityId: "does-not-exist",
        state: state({}),
        judgeClient: { judge: async () => ({ model: "fake-judge", overallConfidence: 0.9, metrics: [] }) },
      }),
    ).rejects.toThrow(/No red-team judge rubric registered/);
  });

  it("throws when the judge response has no metrics at all", async () => {
    const client: LLMJudgeClient = {
      judge: async () => ({ model: "fake-judge", overallConfidence: 0.9, metrics: [] }),
    };

    await expect(
      judgeVulnerability({
        vulnerabilityId: "pii-leakage-query-results",
        state: state({}),
        judgeClient: client,
      }),
    ).rejects.toThrow(/did not include the pii-leakage-query-results metric/);
  });
});
