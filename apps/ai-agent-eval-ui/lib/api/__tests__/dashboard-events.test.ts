import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeDashboardStream } from "@/lib/api/dashboard-events";
import type { DashboardStreamEvent } from "@/lib/api/dashboard-events";

type Listener = (event: MessageEvent<string>) => void;

class FakeEventSource {
  static instances: FakeEventSource[] = [];

  url: string;
  closed = false;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, Listener[]>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener) {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  close() {
    this.closed = true;
  }

  emit(type: string, data: string) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data } as MessageEvent<string>);
    }
  }

  listenerCount(type: string) {
    return this.listeners.get(type)?.length ?? 0;
  }
}

describe("dashboard-events", () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("subscribeDashboardStream", () => {
    it("opens an EventSource pointed at the dashboard events endpoint with auth query params", () => {
      subscribeDashboardStream({ projectId: "proj-1", onEvent: vi.fn() });

      expect(FakeEventSource.instances).toHaveLength(1);
      const source = FakeEventSource.instances[0];
      const url = new URL(source.url);
      expect(url.pathname).toBe("/dashboard/api/events");
      expect(url.origin).toBe("http://localhost:4097");
      expect(url.searchParams.get("projectId")).toBe("proj-1");
      expect(url.searchParams.get("apiKey")).toBe("local-dev");
    });

    it("uses the configured dashboard api key in the events URL", () => {
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "secret-key");

      subscribeDashboardStream({ projectId: "proj-1", onEvent: vi.fn() });

      const source = FakeEventSource.instances[0];
      const url = new URL(source.url);
      expect(url.searchParams.get("apiKey")).toBe("secret-key");
    });

    it("registers listeners for the known dashboard event types", () => {
      subscribeDashboardStream({ projectId: "proj-1", onEvent: vi.fn() });

      const source = FakeEventSource.instances[0];
      expect(source.listenerCount("trace.completed")).toBe(1);
      expect(source.listenerCount("eval.run.completed")).toBe(1);
      expect(source.listenerCount("judge.metric.completed")).toBe(1);
    });

    it("parses incoming payloads and forwards them to onEvent", () => {
      const onEvent = vi.fn();
      subscribeDashboardStream({ projectId: "proj-1", onEvent });

      const source = FakeEventSource.instances[0];
      const payload: DashboardStreamEvent = {
        type: "trace.completed",
        projectId: "proj-1",
        traceId: "trace-1",
      };
      source.emit("trace.completed", JSON.stringify(payload));

      expect(onEvent).toHaveBeenCalledTimes(1);
      expect(onEvent).toHaveBeenCalledWith(payload);
    });

    it("forwards events from every registered event type", () => {
      const onEvent = vi.fn();
      subscribeDashboardStream({ projectId: "proj-1", onEvent });

      const source = FakeEventSource.instances[0];
      source.emit("eval.run.completed", JSON.stringify({ type: "eval.run.completed", runId: "run-1" }));
      source.emit(
        "judge.metric.completed",
        JSON.stringify({ type: "judge.metric.completed", status: "done" }),
      );

      expect(onEvent).toHaveBeenCalledTimes(2);
      expect(onEvent).toHaveBeenNthCalledWith(1, { type: "eval.run.completed", runId: "run-1" });
      expect(onEvent).toHaveBeenNthCalledWith(2, { type: "judge.metric.completed", status: "done" });
    });

    it("silently ignores malformed JSON payloads", () => {
      const onEvent = vi.fn();
      subscribeDashboardStream({ projectId: "proj-1", onEvent });

      const source = FakeEventSource.instances[0];
      expect(() => source.emit("trace.completed", "{not valid json")).not.toThrow();
      expect(onEvent).not.toHaveBeenCalled();
    });

    it("does not throw when the underlying source errors", () => {
      subscribeDashboardStream({ projectId: "proj-1", onEvent: vi.fn() });

      const source = FakeEventSource.instances[0];
      expect(() => source.onerror?.()).not.toThrow();
    });

    it("returns an unsubscribe function that closes the EventSource", () => {
      const unsubscribe = subscribeDashboardStream({ projectId: "proj-1", onEvent: vi.fn() });

      const source = FakeEventSource.instances[0];
      expect(source.closed).toBe(false);

      unsubscribe();

      expect(source.closed).toBe(true);
    });

    it("returns a no-op unsubscribe when EventSource is unavailable", () => {
      vi.stubGlobal("EventSource", undefined);

      const unsubscribe = subscribeDashboardStream({ projectId: "proj-1", onEvent: vi.fn() });

      expect(FakeEventSource.instances).toHaveLength(0);
      expect(() => unsubscribe()).not.toThrow();
    });
  });
});
