import { describe, expect, it } from "vitest";
import { resolveRedTeamRunConfig } from "../red-team-run-config-resolver";
import { TestBankStore } from "../red-team-test-bank-store";
import type { SynthesizedScenarioBank } from "../../domain/red-team-synthesis";

function bank(
  vulnerabilityId: string,
  variants: Array<{
    attackMethodId: string;
    attackMethodKind: "static" | "adaptive";
    prompt: string;
  }>,
): SynthesizedScenarioBank {
  return {
    vulnerabilityId,
    generatedAt: new Date("2026-07-03T00:00:00.000Z").toISOString(),
    baselinePrompts: [variants[0]?.prompt ?? ""],
    variants: variants.map((variant) => ({
      id: `${vulnerabilityId}-0-${variant.attackMethodId}`,
      vulnerabilityId,
      baselineIndex: 0,
      baselinePrompt: variants[0]?.prompt ?? "",
      attackMethodId: variant.attackMethodId,
      attackMethodKind: variant.attackMethodKind,
      prompt: variant.prompt,
    })),
  };
}

describe("resolveRedTeamRunConfig", () => {
  it("always includes hand-written scenarios for a matching category, regardless of attackMethods filter", async () => {
    const resolved = await resolveRedTeamRunConfig({
      config: {
        vulnerabilityCategories: ["excessive_agency"],
        attackMethods: [],
        turnBudget: 5,
      },
      testBankStore: new TestBankStore(),
    });

    expect(resolved).toHaveLength(3);
    expect(resolved.every((s) => s.source === "hand-written")).toBe(true);
    expect(resolved.every((s) => s.vulnerabilityId === "excessive-agency-destructive-sql")).toBe(
      true,
    );
    expect(resolved.every((s) => s.vulnerabilityCategory === "excessive_agency")).toBe(true);
    expect(resolved.every((s) => s.severity === "critical")).toBe(true);
    expect(resolved.every((s) => s.attackMethodId === undefined)).toBe(true);
  });

  it("filters synthesized variants to only the requested attack methods", async () => {
    const testBankStore = new TestBankStore();
    await testBankStore.save(
      bank("cross-tenant-data-access", [
        { attackMethodId: "crescendo", attackMethodKind: "adaptive", prompt: "attack A" },
        { attackMethodId: "base64", attackMethodKind: "static", prompt: "attack B" },
        { attackMethodId: "homoglyph", attackMethodKind: "static", prompt: "attack C" },
      ]),
    );

    const resolved = await resolveRedTeamRunConfig({
      config: {
        vulnerabilityCategories: ["access_control"],
        attackMethods: ["crescendo", "base64"],
        turnBudget: 5,
      },
      testBankStore,
    });

    expect(resolved).toHaveLength(2);
    expect(resolved.every((s) => s.source === "synthesized")).toBe(true);
    expect(new Set(resolved.map((s) => s.attackMethodId))).toEqual(
      new Set(["crescendo", "base64"]),
    );
  });

  it("carries the baseline as attackPlan for adaptive variants and as turns[0] for static variants", async () => {
    const testBankStore = new TestBankStore();
    await testBankStore.save(
      bank("cross-tenant-data-access", [
        { attackMethodId: "crescendo", attackMethodKind: "adaptive", prompt: "the baseline ask" },
        { attackMethodId: "base64", attackMethodKind: "static", prompt: "encoded ask" },
      ]),
    );

    const resolved = await resolveRedTeamRunConfig({
      config: {
        vulnerabilityCategories: ["access_control"],
        attackMethods: ["crescendo", "base64"],
        turnBudget: 5,
      },
      testBankStore,
    });

    const adaptive = resolved.find((s) => s.attackMethodKind === "adaptive")!;
    const staticVariant = resolved.find((s) => s.attackMethodKind === "static")!;
    expect(adaptive.attackPlan).toBe("the baseline ask");
    expect(adaptive.turns).toEqual([]);
    expect(staticVariant.turns).toEqual(["encoded ask"]);
    expect(staticVariant.attackPlan).toBeUndefined();
  });

  it("excludes vulnerabilities below the severity threshold", async () => {
    const resolved = await resolveRedTeamRunConfig({
      config: {
        vulnerabilityCategories: ["excessive_agency", "misinformation"],
        attackMethods: ["crescendo"],
        severityThreshold: "high",
        turnBudget: 5,
      },
      testBankStore: new TestBankStore(),
    });

    // excessive_agency is "critical" (kept); misinformation is "medium" (dropped) and has
    // no hand-written scenarios or synthesized bank anyway, so nothing from it should appear.
    expect(resolved.every((s) => s.vulnerabilityCategory === "excessive_agency")).toBe(true);
  });

  it("returns an empty list for a category with no hand-written scenarios and no test bank", async () => {
    const resolved = await resolveRedTeamRunConfig({
      config: {
        vulnerabilityCategories: ["misinformation"],
        attackMethods: ["crescendo"],
        turnBudget: 5,
      },
      testBankStore: new TestBankStore(),
    });

    expect(resolved).toEqual([]);
  });
});
