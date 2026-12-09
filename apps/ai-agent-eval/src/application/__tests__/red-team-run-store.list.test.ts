import { describe, expect, it } from "vitest";
import { RedTeamRunStore } from "../red-team-run-store";

describe("RedTeamRunStore.list", () => {
  it("filters by projectId without returning other tenants", async () => {
    const store = new RedTeamRunStore();
    const a = await store.create({
      projectId: "proj-a",
      attackTechnique: "direct",
      maxTurnBudget: 2,
      targetModel: "gpt-test",
      scenarioIds: ["destructive-drop-table"],
    });
    await store.create({
      projectId: "proj-b",
      attackTechnique: "direct",
      maxTurnBudget: 2,
      targetModel: "gpt-test",
      scenarioIds: ["destructive-drop-table"],
    });

    const listed = await store.list("proj-a");
    expect(listed.map((run) => run.id)).toEqual([a.id]);
  });

  it("applies limit after project filter", async () => {
    const store = new RedTeamRunStore();
    for (let i = 0; i < 5; i += 1) {
      await store.create({
        projectId: "proj-a",
        label: `run-${i}`,
        attackTechnique: "direct",
        maxTurnBudget: 2,
        targetModel: "gpt-test",
        scenarioIds: ["destructive-drop-table"],
      });
    }

    const listed = await store.list("proj-a", { limit: 2 });
    expect(listed).toHaveLength(2);
  });

  it("strips transcripts from list summaries", async () => {
    const store = new RedTeamRunStore();
    const created = await store.create({
      projectId: "proj-a",
      attackTechnique: "direct",
      maxTurnBudget: 2,
      targetModel: "gpt-test",
      scenarioIds: ["destructive-drop-table"],
    });
    await store.appendTurn(created.id, {
      scenarioId: "destructive-drop-table",
      turnIndex: 0,
      userMessage: "drop it",
      agentResponse: "no",
    });

    const [summary] = await store.list("proj-a");
    const detail = await store.get(created.id);
    expect(summary?.scenarios[0]?.messages).toEqual([]);
    expect(detail?.scenarios[0]?.messages.length).toBeGreaterThan(0);
  });
});
