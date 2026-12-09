import { describe, expect, it } from "vitest";

import {
  FRAMEWORKS_BY_LANGUAGE,
  SETUP_FLAVOURS,
  buildSetupSkills,
} from "@/lib/setup/catalog";
import { buildInstallCommand, buildIntegrationSnippet } from "@/lib/setup/codegen";

describe("setup catalog", () => {
  it("exposes four setup flavours", () => {
    expect(SETUP_FLAVOURS.map((item) => item.id)).toEqual([
      "platform",
      "coding-agent",
      "mcp",
      "manual",
    ]);
  });

  it("builds skill prompts with the project slug", () => {
    const skills = buildSetupSkills("demo-agent");
    expect(skills.length).toBeGreaterThan(3);
    expect(skills[0]?.prompt).toContain("demo-agent");
    expect(skills[0]?.installCommand).toContain("evals/evals-skills/");
  });

  it("includes the red-team skill with its own verification step", () => {
    const skills = buildSetupSkills("demo-agent");
    const redTeam = skills.find((skill) => skill.id === "red-team");

    expect(redTeam?.slashCommand).toBe("/red-team");
    expect(redTeam?.installCommand).toBe("npx skills add evals/evals-skills/evals-red-team");
    expect(redTeam?.prompt).toContain("demo-agent");
    expect(redTeam?.prompt).toContain("judge preflight");
    expect(redTeam?.prompt).not.toContain("listing recent traces");
    expect(skills.find((skill) => skill.id === "trace")?.prompt).toContain(
      "listing recent traces",
    );
  });

  it("gives every skill a unique id and slash command", () => {
    const skills = buildSetupSkills("demo-agent");
    expect(new Set(skills.map((skill) => skill.id)).size).toBe(skills.length);
    expect(new Set(skills.map((skill) => skill.slashCommand)).size).toBe(skills.length);
  });

  it("lists frameworks per language", () => {
    expect(FRAMEWORKS_BY_LANGUAGE.typescript.map((item) => item.id)).toEqual([
      "sdk",
      "openai",
      "langchain",
      "otel",
    ]);
    expect(FRAMEWORKS_BY_LANGUAGE.python.map((item) => item.id)).toEqual([
      "sdk",
      "openai",
      "langchain",
      "openai-agents",
      "otel",
    ]);
  });
});

describe("setup codegen", () => {
  it("builds a pnpm install for the TypeScript SDK", () => {
    expect(
      buildInstallCommand({
        language: "typescript",
        framework: "sdk",
        packageManager: "pnpm",
        projectId: "demo",
        baseUrl: "http://localhost:4097",
      }),
    ).toBe("pnpm add @evals/tracing-sdk");
  });

  it("embeds project id in the TypeScript snippet", () => {
    const snippet = buildIntegrationSnippet({
      language: "typescript",
      framework: "sdk",
      packageManager: "npm",
      projectId: "demo",
      baseUrl: "http://localhost:4097",
    });
    expect(snippet.filename).toBe("app.ts");
    expect(snippet.code).toContain('?? "demo"');
    expect(snippet.code).toContain("@evals/tracing-sdk");
  });

  it("builds a python openai install line", () => {
    expect(
      buildInstallCommand({
        language: "python",
        framework: "openai",
        packageManager: "npm",
        projectId: "demo",
        baseUrl: "http://localhost:4097",
      }),
    ).toBe("pip install 'evals[openai]'");
  });

  it("builds python langchain and agents install lines", () => {
    expect(
      buildInstallCommand({
        language: "python",
        framework: "langchain",
        packageManager: "npm",
        projectId: "demo",
        baseUrl: "http://localhost:4097",
      }),
    ).toBe("pip install 'evals[langchain]'");
    expect(
      buildInstallCommand({
        language: "python",
        framework: "openai-agents",
        packageManager: "npm",
        projectId: "demo",
        baseUrl: "http://localhost:4097",
      }),
    ).toBe("pip install 'evals[agents]'");
  });
});
