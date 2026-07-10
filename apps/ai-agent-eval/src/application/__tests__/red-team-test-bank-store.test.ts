import { describe, expect, it } from "vitest";
import { TestBankStore } from "../red-team-test-bank-store";
import type { SynthesizedScenarioBank } from "../../domain/red-team-synthesis";

function bank(overrides: Partial<SynthesizedScenarioBank> = {}): SynthesizedScenarioBank {
  return {
    vulnerabilityId: "cross-tenant-data-access",
    generatedAt: new Date("2026-07-03T00:00:00.000Z").toISOString(),
    baselinePrompts: ["prompt 1", "prompt 2"],
    variants: [],
    ...overrides,
  };
}

describe("TestBankStore (in-memory)", () => {
  it("returns undefined for a bank that was never saved", async () => {
    const store = new TestBankStore();
    expect(await store.get("cross-tenant-data-access")).toBeUndefined();
  });

  it("round-trips a saved bank", async () => {
    const store = new TestBankStore();
    await store.save(bank());
    expect(await store.get("cross-tenant-data-access")).toEqual(bank());
  });

  it("overwrites the bank for the same vulnerability on re-save", async () => {
    const store = new TestBankStore();
    await store.save(bank({ baselinePrompts: ["old"] }));
    await store.save(bank({ baselinePrompts: ["new"] }));

    const saved = await store.get("cross-tenant-data-access");
    expect(saved?.baselinePrompts).toEqual(["new"]);
  });

  it("returns independent clones, not shared references", async () => {
    const store = new TestBankStore();
    await store.save(bank());
    const first = await store.get("cross-tenant-data-access");
    first!.baselinePrompts.push("mutated");

    const second = await store.get("cross-tenant-data-access");
    expect(second?.baselinePrompts).toEqual(["prompt 1", "prompt 2"]);
  });

  it("lists all saved banks", async () => {
    const store = new TestBankStore();
    await store.save(bank({ vulnerabilityId: "a" }));
    await store.save(bank({ vulnerabilityId: "b" }));

    const all = await store.list();
    expect(all.map((b) => b.vulnerabilityId).sort()).toEqual(["a", "b"]);
  });
});
