import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAnnotationQueue, fetchAnnotationQueues } from "@/lib/api/annotation-queues";

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

function errorResponse(status: number) {
  return {
    ok: false,
    status,
    text: async () => "unused",
  } as Response;
}

describe("annotation-queues", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("fetchAnnotationQueues", () => {
    it("fetches queues for a project with auth headers", async () => {
      const queues = [{ id: "q1", projectId: "proj-1", name: "Reviewers", items: [] }];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ queues }));

      const result = await fetchAnnotationQueues("proj-1");

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/annotations/queues?projectId=proj-1");
      expect(init.cache).toBe("no-store");
      expect(init.credentials).toBe("include");
      expect(init.headers).toEqual({});
      expect(result).toEqual(queues);
    });

    it("throws a status-only error when the response is not ok", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(500));

      await expect(fetchAnnotationQueues("proj-1")).rejects.toThrow(
        "Failed to load annotation queues (500)",
      );
    });
  });

  describe("createAnnotationQueue", () => {
    it("posts the queue params and returns the created queue", async () => {
      const queue = {
        id: "q1",
        projectId: "proj-1",
        name: "Reviewers",
        items: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ queue }));

      const params = { projectId: "proj-1", name: "Reviewers", description: "Human review" };
      const result = await createAnnotationQueue(params);

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/annotations/queues");
      expect(init.method).toBe("POST");
      expect(init.credentials).toBe("include");
      expect(init.headers).toEqual({
        "content-type": "application/json",
      });
      expect(JSON.parse(init.body as string)).toEqual(params);
      expect(result).toEqual(queue);
    });

    it("throws a status-only error when creation fails", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(400));

      await expect(
        createAnnotationQueue({ projectId: "proj-1", name: "Bad" }),
      ).rejects.toThrow("Failed to create annotation queue (400)");
    });
  });
});
