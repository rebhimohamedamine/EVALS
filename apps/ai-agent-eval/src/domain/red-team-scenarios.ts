import type { RedTeamScenario } from "./red-team";
import { ScenarioRegistry } from "./registries/scenario.registry";

export function getRedTeamScenario(id: string): RedTeamScenario | undefined {
  return ScenarioRegistry.get(id);
}

export function listRedTeamScenarios(): RedTeamScenario[] {
  return ScenarioRegistry.list();
}
