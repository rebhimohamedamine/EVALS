import { describe, expect, it } from "vitest";
import { buildRedTeamScripts } from "@/lib/red-team/run-scripts";

const input = {
  baseUrl: "http://localhost:4097",
  projectId: "proj-1",
  targetModel: "gpt-4.1",
  label: 'Weekly "regression"',
  config: {
    vulnerabilityCategories: ["excessive_agency", "pii_leakage"] as const,
    attackMethods: ["crescendo", "base64"],
    severityThreshold: "high" as const,
    turnBudget: 12,
  },
};

function build(overrides: Partial<typeof input> = {}) {
  return buildRedTeamScripts({
    ...input,
    config: { ...input.config, vulnerabilityCategories: [...input.config.vulnerabilityCategories] },
    ...overrides,
  });
}

describe("buildRedTeamScripts", () => {
  it("bakes the selected configuration into both scripts", () => {
    const { typescript, python } = build();

    expect(typescript).toContain('vulnerabilityCategories: ["excessive_agency", "pii_leakage"]');
    expect(typescript).toContain('attackMethods: ["crescendo", "base64"]');
    expect(typescript).toContain('severityThreshold: "high"');
    expect(typescript).toContain('targetModel: "gpt-4.1"');
    expect(python).toContain('"vulnerabilityCategories": ["excessive_agency", "pii_leakage"]');
    expect(python).toContain('"attackMethods": ["crescendo", "base64"]');
    expect(python).toContain('"severityThreshold": "high"');
    expect(python).toContain('"targetModel": "gpt-4.1"');
  });

  it("applies the turn budget to the attacker as well as the run config", () => {
    // Without attacker.totalTurns the SDK falls back to RED_TEAM_MAX_TURNS (50).
    const { typescript, python } = build();

    expect(typescript).toContain("turnBudget: 12");
    expect(typescript).toContain("attacker: { totalTurns: 12 }");
    expect(python).toContain('"turnBudget": 12');
    expect(python).toContain('"attacker": {"totalTurns": 12}');
  });

  it("keeps a clearly marked placeholder where the agent is called", () => {
    const { typescript, python } = build();

    expect(typescript).toContain("TODO: replace with a call to YOUR agent");
    expect(typescript).toContain("callMyAgent is not implemented");
    expect(python).toContain("TODO: replace with a call to YOUR agent")
    expect(python).toContain("call_my_agent is not implemented");
  });

  it("escapes user-typed values so the scripts stay valid", () => {
    const { typescript, python } = build();

    expect(typescript).toContain('runLabel: "Weekly \\"regression\\""');
    expect(python).toContain('"runLabel": "Weekly \\"regression\\""');
  });

  it("omits optional fields that were not set", () => {
    const { typescript, python } = build({
      label: undefined,
      config: { ...input.config, vulnerabilityCategories: ["pii_leakage"], severityThreshold: undefined },
    });

    expect(typescript).not.toContain("severityThreshold");
    expect(typescript).not.toContain("runLabel");
    expect(python).not.toContain("severityThreshold");
    expect(python).not.toContain("runLabel");
  });
});
