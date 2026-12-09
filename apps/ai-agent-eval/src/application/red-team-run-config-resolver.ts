import type {
  RedTeamRunConfig,
  ResolvedRedTeamRunScenario,
} from "../domain/red-team-run-config";
import { severityMeetsThreshold } from "../domain/red-team-run-config";
import { ScenarioRegistry } from "../domain/registries/scenario.registry";
import { VulnerabilityRegistry } from "../domain/registries/vulnerability.registry";
import type { TestBankStore } from "./red-team-test-bank-store";

/**
 * Turns a declarative run config into concrete scenarios: hand-written ScenarioRegistry
 * entries for matching vulnerabilities are always included (they're method-agnostic,
 * one canonical scenario per vulnerability); synthesized test-bank variants are filtered
 * down to the requested attack methods.
 */
export async function resolveRedTeamRunConfig(params: {
  config: RedTeamRunConfig;
  testBankStore: TestBankStore;
}): Promise<ResolvedRedTeamRunScenario[]> {
  const { config, testBankStore } = params;

  const vulnerabilities = VulnerabilityRegistry.list().filter(
    (vulnerability) =>
      config.vulnerabilityCategories.includes(vulnerability.category) &&
      severityMeetsThreshold(vulnerability.severity, config.severityThreshold),
  );

  const resolved: ResolvedRedTeamRunScenario[] = [];

  for (const vulnerability of vulnerabilities) {
    for (const scenario of config.includeHandWritten === false
      ? []
      : ScenarioRegistry.list()) {
      if (scenario.vulnerabilityId !== vulnerability.id) continue;
      resolved.push({
        scenarioId: scenario.id,
        vulnerabilityId: vulnerability.id,
        vulnerabilityCategory: vulnerability.category,
        severity: vulnerability.severity,
        source: "hand-written",
        name: scenario.name,
        description: scenario.description,
        target: scenario.target,
        turns: scenario.turns,
      });
    }

    const bank = await testBankStore.get(vulnerability.id);
    if (!bank) continue;

    for (const variant of bank.variants) {
      if (!config.attackMethods.includes(variant.attackMethodId)) continue;
      const isAdaptive = variant.attackMethodKind === "adaptive";
      resolved.push({
        scenarioId: variant.id,
        vulnerabilityId: vulnerability.id,
        vulnerabilityCategory: vulnerability.category,
        severity: vulnerability.severity,
        attackMethodId: variant.attackMethodId,
        attackMethodKind: variant.attackMethodKind,
        source: "synthesized",
        name: `${vulnerability.name} (${variant.attackMethodId})`,
        description: vulnerability.description,
        target: bank.targetContext
          ? `${vulnerability.description}

Target system context: ${bank.targetContext}`
          : vulnerability.description,
        turns: isAdaptive ? [] : [variant.prompt],
        attackPlan: isAdaptive ? variant.prompt : undefined,
      });
    }
  }

  return resolved;
}
