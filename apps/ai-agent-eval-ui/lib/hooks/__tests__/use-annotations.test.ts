import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAnnotations } from "@/lib/hooks/use-annotations";
import {
  createAnnotation,
  deleteAnnotation,
  fetchAnnotationConfig,
  fetchAnnotations,
  updateAnnotation,
} from "@/lib/api/annotations";
import type { RuntimeAnnotation, RuntimeAnnotationConfig } from "@/types/annotations";

vi.mock("@/lib/api/annotations", () => ({
  createAnnotation: vi.fn(),
  deleteAnnotation: vi.fn(),
  fetchAnnotationConfig: vi.fn(),
  fetchAnnotations: vi.fn(),
  updateAnnotation: vi.fn(),
}));

const mockConfig: RuntimeAnnotationConfig = {
  version: "1",
  annotation_types: {
    quality: { type: "categorical", labels: ["good", "bad"] },
  },
};

function makeAnnotation(overrides: Partial<RuntimeAnnotation> = {}): RuntimeAnnotation {
  return {
    id: "ann-1",
    trace_id: "trace-1",
    type: "categorical",
    key: "quality",
    value: "good",
    created_at: "2026-01-01T00:00:00.000Z",
    created_by: "user-1",
    ...overrides,
  };
}

describe("useAnnotations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts in a loading state and populates config/annotations once fetches resolve", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockResolvedValue([makeAnnotation()]);

    const { result } = renderHook(() => useAnnotations({ traceId: "trace-1" }));

    expect(result.current.loading).toBe(true);
    expect(result.current.annotations).toEqual([]);

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.annotations).toEqual([makeAnnotation()]);
    expect(result.current.config).toEqual(mockConfig);
    expect(result.current.error).toBeNull();
    expect(fetchAnnotations).toHaveBeenCalledWith({
      traceId: "trace-1",
      spanId: undefined,
      type: undefined,
      key: undefined,
      user: undefined,
    });
  });

  it("passes through the optional filter params to fetchAnnotations", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockResolvedValue([]);

    const { result } = renderHook(() =>
      useAnnotations({ traceId: "trace-1", spanId: "span-9", type: "freeform", key: "notes", user: "nora" }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(fetchAnnotations).toHaveBeenCalledWith({
      traceId: "trace-1",
      spanId: "span-9",
      type: "freeform",
      key: "notes",
      user: "nora",
    });
  });

  it("surfaces an Error's message and stops loading when a fetch rejects", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockRejectedValue(new Error("Annotation API request failed (500)"));

    const { result } = renderHook(() => useAnnotations({ traceId: "trace-1" }));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe("Annotation API request failed (500)");
    expect(result.current.annotations).toEqual([]);
    expect(result.current.config).toBeNull();
  });

  it("falls back to a generic error message when a non-Error value is thrown", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockRejectedValue("boom");

    const { result } = renderHook(() => useAnnotations({ traceId: "trace-1" }));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe("Failed to load annotations");
  });

  it("create() prepends the created annotation to the list and returns it", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockResolvedValue([makeAnnotation({ id: "ann-existing" })]);
    const created = makeAnnotation({ id: "ann-new" });
    vi.mocked(createAnnotation).mockResolvedValue(created);

    const { result } = renderHook(() => useAnnotations({ traceId: "trace-1" }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let returned: RuntimeAnnotation | undefined;
    await act(async () => {
      returned = await result.current.create({
        trace_id: "trace-1",
        type: "categorical",
        key: "quality",
        value: "good",
      });
    });

    expect(returned).toEqual(created);
    expect(result.current.annotations.map((annotation) => annotation.id)).toEqual(["ann-new", "ann-existing"]);
  });

  it("update() replaces only the matching annotation", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockResolvedValue([
      makeAnnotation({ id: "ann-1", value: "good" }),
      makeAnnotation({ id: "ann-2", value: "neutral" }),
    ]);
    const updated = makeAnnotation({ id: "ann-1", value: "bad" });
    vi.mocked(updateAnnotation).mockResolvedValue(updated);

    const { result } = renderHook(() => useAnnotations({ traceId: "trace-1" }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.update("ann-1", { value: "bad" });
    });

    expect(updateAnnotation).toHaveBeenCalledWith("ann-1", { value: "bad" });
    expect(result.current.annotations.find((annotation) => annotation.id === "ann-1")?.value).toBe("bad");
    expect(result.current.annotations.find((annotation) => annotation.id === "ann-2")?.value).toBe("neutral");
  });

  it("remove() deletes the annotation from state", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockResolvedValue([
      makeAnnotation({ id: "ann-1" }),
      makeAnnotation({ id: "ann-2" }),
    ]);
    vi.mocked(deleteAnnotation).mockResolvedValue(makeAnnotation({ id: "ann-1" }));

    const { result } = renderHook(() => useAnnotations({ traceId: "trace-1" }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.remove("ann-1");
    });

    expect(deleteAnnotation).toHaveBeenCalledWith("ann-1");
    expect(result.current.annotations.map((annotation) => annotation.id)).toEqual(["ann-2"]);
  });

  it("reload() re-runs both fetches", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockResolvedValue([]);

    const { result } = renderHook(() => useAnnotations({ traceId: "trace-1" }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(fetchAnnotations).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.reload();
    });

    expect(fetchAnnotations).toHaveBeenCalledTimes(2);
  });

  it("re-fetches when the traceId param changes", async () => {
    vi.mocked(fetchAnnotationConfig).mockResolvedValue(mockConfig);
    vi.mocked(fetchAnnotations).mockResolvedValue([]);

    const { result, rerender } = renderHook(({ traceId }) => useAnnotations({ traceId }), {
      initialProps: { traceId: "trace-1" },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));

    rerender({ traceId: "trace-2" });

    await waitFor(() =>
      expect(fetchAnnotations).toHaveBeenLastCalledWith(expect.objectContaining({ traceId: "trace-2" })),
    );
  });
});
