import { describe, expect, it } from "vitest";

import { buildEvalEnv, buildMcpJson, buildMcpJsonString } from "@/lib/setup/snippets";

describe("setup snippets", () => {
  it("builds a .env block with project slug and base URL", () => {
    expect(
      buildEvalEnv({
        apiKey: "sk-test",
        projectId: "demo",
        baseUrl: "http://localhost:4097/",
      }),
    ).toBe(
      [
        'EVAL_API_KEY="sk-test"',
        'EVAL_PROJECT_ID="demo"',
        'EVAL_BASE_URL="http://localhost:4097"',
        "",
      ].join("\n"),
    );
  });

  it("uses a placeholder project id when none is provided", () => {
    expect(buildEvalEnv({ apiKey: "sk-test" })).toContain(
      'EVAL_PROJECT_ID="<your-project-slug>"',
    );
  });

  it("builds HTTP MCP JSON with Bearer auth", () => {
    expect(
      buildMcpJson({
        apiKey: "sk-test",
        projectId: "demo",
        baseUrl: "https://evals.example.com",
      }),
    ).toEqual({
      mcpServers: {
        evals: {
          url: "https://evals.example.com/mcp",
          headers: {
            Authorization: "Bearer sk-test",
          },
        },
      },
    });
  });

  it("stringifies MCP JSON with a trailing newline", () => {
    const text = buildMcpJsonString({ apiKey: "sk-test", baseUrl: "http://localhost:4097" });
    expect(text.endsWith("\n")).toBe(true);
    expect(JSON.parse(text)).toMatchObject({
      mcpServers: { evals: { url: "http://localhost:4097/mcp" } },
    });
  });
});
