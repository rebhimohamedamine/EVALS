import { describe, expect, it, vi } from "vitest";
import { TraceSession } from "../trace-session";
import type { TracingHttpClient } from "../../client/tracing-http-client";
import type { FlushWorker } from "../flush-worker";
import type { AddStepPayload } from "../../types";

function makeSession() {
  const steps: AddStepPayload[] = [];
  const client = {
    addStep: vi.fn(async (_traceId: string, payload: AddStepPayload) => {
      steps.push(payload);
    }),
  } as unknown as TracingHttpClient;
  const worker = {
    enqueue: (operation: () => Promise<void>) => void operation(),
  } as unknown as FlushWorker;

  const session = new TraceSession({
    traceId: "trace-1",
    client,
    worker,
    failSilently: true,
  });

  return { session, steps };
}

const base = {
  input: null,
  output: null,
  latencyMs: 5,
  startedAt: new Date(),
  endedAt: new Date(),
};

describe("TraceSession.addStep", () => {
  it("generates an id and a null parentId at the root", () => {
    const { session, steps } = makeSession();
    session.addStep({ type: "custom", name: "root", ...base });

    expect(steps).toHaveLength(1);
    expect(typeof steps[0].id).toBe("string");
    expect(steps[0].id).not.toBe("");
    expect(steps[0].parentId).toBeNull();
  });

  it("keeps an explicitly-provided id and parentId", () => {
    const { session, steps } = makeSession();
    session.addStep({
      type: "custom",
      name: "explicit",
      id: "step-1",
      parentId: "step-0",
      ...base,
    });

    expect(steps[0].id).toBe("step-1");
    expect(steps[0].parentId).toBe("step-0");
  });

  it("defaults parentId to the currently active step", () => {
    const { session, steps } = makeSession();

    session.withActiveStep("parent-step", () => {
      session.addStep({ type: "custom", name: "child", ...base });
    });

    expect(steps[0].parentId).toBe("parent-step");
  });

  it("nests steps added inside an async active step across awaits", async () => {
    const { session, steps } = makeSession();

    await session.withActiveStep("async-parent", async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      session.addStep({ type: "custom", name: "child", ...base });
    });

    // Outside the active scope, parentId falls back to null again.
    session.addStep({ type: "custom", name: "sibling-of-parent", ...base });

    expect(steps[0].parentId).toBe("async-parent");
    expect(steps[1].parentId).toBeNull();
  });
});
