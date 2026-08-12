import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAnnotation,
  deleteAnnotation,
  fetchAnnotationConfig,
  fetchAnnotations,
  updateAnnotation,
} from "@/lib/api/annotations";

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

function errorResponse(status: number, message: string) {
  return {
    ok: false,
    status,
    text: async () => message,
  } as Response;
}

describe("annotations", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("fetchAnnotationConfig", () => {
    it("fetches the annotation config with the standard annotation headers", async () => {
      const config = { annotation_types: {} };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse(config));

      const result = await fetchAnnotationConfig();

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/annotations/config");
      expect(init.cache).toBe("no-store");
      expect(init.credentials).toBe("include");
      expect(init.headers).toEqual({
        "content-type": "application/json",
        "x-user-id": "local-user",
        "x-user-role": "annotator",
      });
      expect(result).toEqual(config);
    });

    it("throws with the response status and body on failure", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(500, "server error"));

      await expect(fetchAnnotationConfig()).rejects.toThrow(
        "Annotation API request failed (500): server error",
      );
    });
  });

  describe("fetchAnnotations", () => {
    it("builds the query string from the provided filters", async () => {
      const annotations = [{ id: "a1" }];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ annotations }));

      const result = await fetchAnnotations({
        traceId: "trace-1",
        spanId: "span-1",
        type: "categorical",
        key: "quality",
        user: "alice",
      });

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/annotations");
      expect(parsed.searchParams.get("trace_id")).toBe("trace-1");
      expect(parsed.searchParams.get("span_id")).toBe("span-1");
      expect(parsed.searchParams.get("type")).toBe("categorical");
      expect(parsed.searchParams.get("key")).toBe("quality");
      expect(parsed.searchParams.get("created_by")).toBe("alice");
      expect(result).toEqual(annotations);
    });

    it("omits optional filters that are not provided", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ annotations: [] }));

      await fetchAnnotations({ traceId: "trace-1" });

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("trace_id")).toBe("trace-1");
      expect(parsed.searchParams.has("span_id")).toBe(false);
      expect(parsed.searchParams.has("type")).toBe(false);
      expect(parsed.searchParams.has("key")).toBe(false);
      expect(parsed.searchParams.has("created_by")).toBe(false);
    });
  });

  describe("createAnnotation", () => {
    it("posts the annotation input", async () => {
      const created = { id: "a1", trace_id: "trace-1" };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse(created));

      const input = {
        trace_id: "trace-1",
        type: "categorical" as const,
        key: "quality",
        value: "good",
      };
      const result = await createAnnotation(input);

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/annotations");
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual(input);
      expect(result).toEqual(created);
    });
  });

  describe("updateAnnotation", () => {
    it("patches the annotation by id, encoding it in the URL", async () => {
      const updated = { id: "a with space" };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse(updated));

      const result = await updateAnnotation("a with space", { value: "great" });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/annotations/a%20with%20space");
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ value: "great" });
      expect(result).toEqual(updated);
    });
  });

  describe("deleteAnnotation", () => {
    it("sends a DELETE request for the given id", async () => {
      const deleted = { id: "a1" };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse(deleted));

      const result = await deleteAnnotation("a1");

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/annotations/a1");
      expect(init.method).toBe("DELETE");
      expect(result).toEqual(deleted);
    });
  });
});
