import { describe, expect, it, vi } from "vitest";
import { AskEviUseCase } from "../use-cases/ask-evi.use-case";
import type { EviCurrentUIContext } from "../../domain/evi";

const baseContext: EviCurrentUIContext = {
  schema_version: "1.0",
  captured_at: new Date().toISOString(),
  route: "observability.logs",
  project_id: "proj-1",
};

describe("AskEviUseCase commands", () => {
  it("handles /help without LLM", async () => {
    const ask = new AskEviUseCase(
      { execute: vi.fn() } as never,
      { execute: vi.fn() } as never,
    );
    const response = await ask.execute({
      projectId: "proj-1",
      message: "/help",
      uiContext: baseContext,
    });
    expect(response.mode).toBe("heuristic");
    expect(response.message.content).toContain("/analyze");
  });

  it("handles /clear by issuing a fresh conversation id", async () => {
    const ask = new AskEviUseCase(
      { execute: vi.fn() } as never,
      { execute: vi.fn() } as never,
    );
    const response = await ask.execute({
      projectId: "proj-1",
      message: "/clear",
      conversationId: "old-session",
      uiContext: baseContext,
    });
    expect(response.mode).toBe("heuristic");
    expect(response.conversation_id).not.toBe("old-session");
    expect(response.message.content).toMatch(/New session/i);
  });
});
