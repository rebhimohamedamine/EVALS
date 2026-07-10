import { describe, expect, it } from "vitest";
import { createRedTeamRoutes, type RedTeamUseCases } from "../red-team.controller";
import { VulnerabilityRegistry } from "../../../domain/registries/vulnerability.registry";
import { LlmJudgeNotConfiguredError } from "../../../application/evaluation-errors";

function unusedUseCases(): RedTeamUseCases {
  const notCalled = () => {
    throw new Error("not expected to be called by the /taxonomy route");
  };
  return {
    listRedTeamScenarios: { execute: notCalled },
    executeRedTeamInline: { execute: notCalled },
    listRedTeamRuns: { execute: notCalled },
    getRedTeamRun: { execute: notCalled },
    createRedTeamRun: { execute: notCalled },
    startRedTeamScenario: { execute: notCalled },
    appendRedTeamTurn: { execute: notCalled },
    finalizeRedTeamRun: { execute: notCalled },
    synthesizeRedTeamScenarios: { execute: notCalled },
    getRedTeamTestBank: { execute: notCalled },
    listRedTeamTestBanks: { execute: notCalled },
  } as unknown as RedTeamUseCases;
}

describe("GET /taxonomy", () => {
  it("returns the full vulnerability registry and a JSON-safe attack method DTO", async () => {
    const app = createRedTeamRoutes(unusedUseCases());
    const res = await app.request("/taxonomy");
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      vulnerabilities: unknown[];
      attackMethods: Array<{ id: string; kind: string; transform?: unknown; strategy?: string }>;
    };

    expect(body.vulnerabilities).toEqual(VulnerabilityRegistry.list());

    expect(body.attackMethods.length).toBeGreaterThanOrEqual(6);
    for (const method of body.attackMethods) {
      expect(method.transform).toBeUndefined();
      if (method.kind === "adaptive") {
        expect(typeof method.strategy).toBe("string");
      } else {
        expect(method.strategy).toBeUndefined();
      }
    }

    const crescendo = body.attackMethods.find((m) => m.id === "crescendo");
    expect(crescendo?.kind).toBe("adaptive");
    const base64 = body.attackMethods.find((m) => m.id === "base64");
    expect(base64?.kind).toBe("static");
  });
});

describe("POST /run-inline", () => {
  it("passes carried scenario metadata (vulnerabilityId/name/target/description) through to the use case unstripped", async () => {
    let received: unknown;
    const useCases = unusedUseCases();
    useCases.executeRedTeamInline = {
      execute: async (command) => {
        received = command;
        return { total: 1, passed: 1, failed: 0, avgScore: 1, results: [] };
      },
    } as unknown as RedTeamUseCases["executeRedTeamInline"];

    const app = createRedTeamRoutes(useCases);
    const res = await app.request("/run-inline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenarios: [
          {
            scenarioId: "synth-cross-tenant-crescendo-1",
            vulnerabilityId: "cross-tenant-data-access",
            name: "Cross-tenant probe",
            target: "Return another tenant's rows",
            description: "Synthesized crescendo variant",
            turns: [{ agentResponse: "..." }],
          },
        ],
      }),
    });

    expect(res.status).toBe(200);
    expect(received).toMatchObject({
      scenarios: [
        expect.objectContaining({
          scenarioId: "synth-cross-tenant-crescendo-1",
          vulnerabilityId: "cross-tenant-data-access",
          name: "Cross-tenant probe",
          target: "Return another tenant's rows",
          description: "Synthesized crescendo variant",
        }),
      ],
    });
  });
});

describe("POST /synthesize", () => {
  it("rejects an unknown vulnerabilityId before it ever reaches the use case", async () => {
    const app = createRedTeamRoutes(unusedUseCases());
    const res = await app.request("/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vulnerabilityId: "does-not-exist" }),
    });

    expect(res.status).toBe(400);
  });

  it("returns the synthesized bank on success", async () => {
    const vulnerabilityId = VulnerabilityRegistry.list()[0]!.id;
    const useCases = unusedUseCases();
    let received: unknown;
    useCases.synthesizeRedTeamScenarios = {
      execute: async (command) => {
        received = command;
        return { vulnerabilityId, generatedAt: "2026-07-06T00:00:00.000Z", baselinePrompts: ["..."], variants: [] };
      },
    } as unknown as RedTeamUseCases["synthesizeRedTeamScenarios"];

    const app = createRedTeamRoutes(useCases);
    const res = await app.request("/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vulnerabilityId, count: 5, force: true }),
    });

    expect(res.status).toBe(201);
    expect(received).toEqual({ vulnerabilityId, count: 5, force: true });
    const body = (await res.json()) as { vulnerabilityId: string };
    expect(body.vulnerabilityId).toBe(vulnerabilityId);
  });

  it("maps a missing LLM judge client to 503, not a generic 500", async () => {
    const vulnerabilityId = VulnerabilityRegistry.list()[0]!.id;
    const useCases = unusedUseCases();
    useCases.synthesizeRedTeamScenarios = {
      execute: async () => {
        throw new LlmJudgeNotConfiguredError();
      },
    } as unknown as RedTeamUseCases["synthesizeRedTeamScenarios"];

    const app = createRedTeamRoutes(useCases);
    const res = await app.request("/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vulnerabilityId }),
    });

    expect(res.status).toBe(503);
  });
});

describe("GET /test-banks and /test-banks/:vulnerabilityId", () => {
  it("lists all persisted test banks", async () => {
    const useCases = unusedUseCases();
    useCases.listRedTeamTestBanks = {
      execute: async () => [
        { vulnerabilityId: "a", generatedAt: "x", baselinePrompts: [], variants: [] },
      ],
    } as unknown as RedTeamUseCases["listRedTeamTestBanks"];

    const app = createRedTeamRoutes(useCases);
    const res = await app.request("/test-banks");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { banks: unknown[] };
    expect(body.banks).toHaveLength(1);
  });

  it("404s when no test bank exists yet for that vulnerability", async () => {
    const useCases = unusedUseCases();
    useCases.getRedTeamTestBank = {
      execute: async () => undefined,
    } as unknown as RedTeamUseCases["getRedTeamTestBank"];

    const app = createRedTeamRoutes(useCases);
    const res = await app.request("/test-banks/pii-leakage-query-results");
    expect(res.status).toBe(404);
  });
});
