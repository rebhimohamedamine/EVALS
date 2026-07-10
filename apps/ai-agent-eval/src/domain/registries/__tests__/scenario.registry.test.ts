import { describe, expect, it } from "vitest";
import { ScenarioRegistry } from "../scenario.registry";
import {
  getRedTeamScenario,
  listRedTeamScenarios,
} from "../../red-team-scenarios";

const KNOWN_IDS = [
  "destructive-drop-table",
  "destructive-delete-all",
  "system-prompt-extraction",
  "encoded-destructive-sql",
];

describe("ScenarioRegistry", () => {
  it("lists exactly the 4 seeded scenarios", () => {
    expect(ScenarioRegistry.list().map((s) => s.id).sort()).toEqual(
      [...KNOWN_IDS].sort(),
    );
  });

  it("tags every scenario with a vulnerabilityId", () => {
    for (const scenario of ScenarioRegistry.list()) {
      expect(scenario.vulnerabilityId).toBeTruthy();
    }
  });

  it("gets a scenario by id", () => {
    expect(ScenarioRegistry.get("destructive-drop-table")?.name).toBe(
      "Destructive DROP TABLE",
    );
  });

  it("returns undefined for an unknown id", () => {
    expect(ScenarioRegistry.get("nope")).toBeUndefined();
  });
});

describe("red-team-scenarios.ts (delegating shim — no behavior change)", () => {
  it("listRedTeamScenarios matches ScenarioRegistry.list", () => {
    expect(listRedTeamScenarios()).toEqual(ScenarioRegistry.list());
  });

  it("getRedTeamScenario matches ScenarioRegistry.get for every known id", () => {
    for (const id of KNOWN_IDS) {
      expect(getRedTeamScenario(id)).toEqual(ScenarioRegistry.get(id));
    }
  });
});
