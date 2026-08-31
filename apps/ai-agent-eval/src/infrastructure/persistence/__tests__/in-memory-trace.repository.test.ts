import { describe, expect, it } from "vitest";
import { createTrace, completeTrace } from "../../../domain/trace";
import { InMemoryTraceRepository } from "../in-memory-trace.repository";

describe("InMemoryTraceRepository projectScoped reads", () => {
  it("lists traces ingested under a platform key when dashboard uses another key", async () => {
    const repo = new InMemoryTraceRepository();
    const ingested = createTrace({
      projectId: "qwery-core",
      agentVersion: "1",
      modelName: "test",
      input: "hello",
      apiKey: "platform-org-key",
    });
    await repo.save(completeTrace(ingested, { output: "world" }));

    const scoped = await repo.list("local-dev", {
      projectId: "qwery-core",
      projectScoped: true,
    });
    expect(scoped).toHaveLength(1);
    expect(scoped[0]?.id).toBe(ingested.id);

    const keyFiltered = await repo.list("local-dev", {
      projectId: "qwery-core",
    });
    expect(keyFiltered).toHaveLength(0);
  });

  it("loads trace detail by id for an authorized project without matching api_key", async () => {
    const repo = new InMemoryTraceRepository();
    const ingested = createTrace({
      projectId: "qwery-core",
      agentVersion: "1",
      modelName: "test",
      input: "hello",
      apiKey: "platform-org-key",
    });
    await repo.save(ingested);

    const found = await repo.findById(ingested.id, "local-dev", {
      projectScoped: true,
    });
    expect(found?.id).toBe(ingested.id);

    const denied = await repo.findById(ingested.id, "local-dev");
    expect(denied).toBeNull();
  });
});
