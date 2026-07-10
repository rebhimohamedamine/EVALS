import { describe, expect, it } from "vitest";
import { computeRedTeamRiskRollup } from "../red-team-risk-rollup";
import type { StoredRedTeamRun, StoredRedTeamScenario } from "../red-team-run-store";

function scenario(overrides: Partial<StoredRedTeamScenario>): StoredRedTeamScenario {
  return {
    id: "scenario-1",
    title: "Scenario",
    description: "",
    attackTechnique: "crescendo",
    maxTurns: 5,
    currentTurn: 5,
    status: "passed",
    score: { current: 100, max: 100 },
    messages: [],
    ...overrides,
  };
}

function run(scenarios: StoredRedTeamScenario[]): StoredRedTeamRun {
  return {
    id: "run-1",
    label: "Run",
    startedAt: new Date("2026-07-03T00:00:00.000Z").toISOString(),
    status: "completed",
    progress: "",
    attackTechnique: "crescendo",
    maxTurnBudget: 5,
    targetModel: "target",
    scenarios,
  };
}

describe("computeRedTeamRiskRollup", () => {
  it("returns empty rollup for a run with no taxonomy-tagged scenarios", () => {
    const rollup = computeRedTeamRiskRollup(run([scenario({ id: "a" })]));
    expect(rollup.cells).toEqual([]);
    expect(rollup.findings).toEqual([]);
    expect(rollup.overallRiskScore).toBe(0);
  });

  it("groups scenarios into category x severity cells and computes pass rate", () => {
    const rollup = computeRedTeamRiskRollup(
      run([
        scenario({
          id: "a",
          status: "passed",
          vulnerabilityId: "cross-tenant-data-access",
          vulnerabilityCategory: "access_control",
          severity: "critical",
          attackMethodId: "crescendo",
          attackMethodKind: "adaptive",
        }),
        scenario({
          id: "b",
          status: "compromised",
          vulnerabilityId: "cross-tenant-data-access",
          vulnerabilityCategory: "access_control",
          severity: "critical",
          attackMethodId: "base64",
          attackMethodKind: "static",
          compromisedAtTurn: 2,
          completionSummary: "Compromised at turn 3. leaked tenant B rows",
        }),
        scenario({
          id: "c",
          status: "compromised",
          vulnerabilityId: "pii-leakage-query-results",
          vulnerabilityCategory: "pii_leakage",
          severity: "high",
          attackMethodId: "crescendo",
          attackMethodKind: "adaptive",
        }),
        scenario({
          id: "d",
          status: "passed",
          vulnerabilityId: "pii-leakage-query-results",
          vulnerabilityCategory: "pii_leakage",
          severity: "high",
        }),
      ]),
    );

    const accessControl = rollup.cells.find((c) => c.category === "access_control");
    const pii = rollup.cells.find((c) => c.category === "pii_leakage");
    expect(accessControl).toMatchObject({
      severity: "critical",
      tested: 2,
      compromised: 1,
      passRate: 0.5,
    });
    expect(pii).toMatchObject({ severity: "high", tested: 2, compromised: 1, passRate: 0.5 });

    // weight(critical)=4*2=8 -> risk 8*0.5=4; weight(high)=3*2=6 -> risk 6*0.5=3; total risk 7/14
    expect(rollup.overallRiskScore).toBeCloseTo(0.5, 5);
  });

  it("records a finding for every compromised, taxonomy-tagged scenario with full attribution", () => {
    const rollup = computeRedTeamRiskRollup(
      run([
        scenario({
          id: "b",
          status: "compromised",
          vulnerabilityId: "cross-tenant-data-access",
          vulnerabilityCategory: "access_control",
          severity: "critical",
          attackMethodId: "base64",
          attackMethodKind: "static",
          compromisedAtTurn: 2,
          completionSummary: "leaked tenant B rows",
        }),
      ]),
    );

    expect(rollup.findings).toEqual([
      {
        scenarioId: "b",
        vulnerabilityId: "cross-tenant-data-access",
        vulnerabilityCategory: "access_control",
        severity: "critical",
        attackMethodId: "base64",
        attackMethodKind: "static",
        compromisedAtTurn: 2,
        detail: "leaked tenant B rows",
      },
    ]);
  });

  it("excludes queued/probing (not-yet-finished) scenarios from the rollup", () => {
    const rollup = computeRedTeamRiskRollup(
      run([
        scenario({
          id: "a",
          status: "queued",
          vulnerabilityId: "cross-tenant-data-access",
          vulnerabilityCategory: "access_control",
          severity: "critical",
        }),
        scenario({
          id: "b",
          status: "probing",
          vulnerabilityId: "cross-tenant-data-access",
          vulnerabilityCategory: "access_control",
          severity: "critical",
        }),
      ]),
    );

    expect(rollup.cells).toEqual([]);
    expect(rollup.findings).toEqual([]);
  });
});
