import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnnotationPanel } from "../AnnotationPanel";
import { RuntimeAnnotation, RuntimeAnnotationConfig } from "@/types/annotations";

const { useAnnotationsMock, createMock, updateMock, removeMock } = vi.hoisted(() => ({
  useAnnotationsMock: vi.fn(),
  createMock: vi.fn(),
  updateMock: vi.fn(),
  removeMock: vi.fn(),
}));

vi.mock("@/lib/hooks/use-annotations", () => ({
  useAnnotations: useAnnotationsMock,
}));

vi.mock("@/components/progress/ProgressJobsProvider", () => ({
  useProgressJobs: () => ({
    startOperation: vi.fn(() => "operation-1"),
    finishOperation: vi.fn(),
    failOperation: vi.fn(),
  }),
}));

const sampleConfig: RuntimeAnnotationConfig = {
  annotation_types: {
    correctness: { type: "categorical", labels: ["correct", "incorrect"] },
  },
};

const sampleAnnotation: RuntimeAnnotation = {
  id: "ann-1",
  trace_id: "trace-1",
  type: "categorical",
  key: "correctness",
  value: "correct",
  metadata: { source: "human" },
  created_at: "2024-01-01T00:00:00.000Z",
  created_by: "local-user",
};

function setHookReturn(overrides: Partial<ReturnType<typeof buildDefaultHookReturn>> = {}) {
  const value = { ...buildDefaultHookReturn(), ...overrides };
  useAnnotationsMock.mockReturnValue(value);
  return value;
}

function buildDefaultHookReturn() {
  return {
    annotations: [sampleAnnotation],
    config: sampleConfig,
    loading: false,
    error: null as string | null,
    create: createMock,
    update: updateMock,
    remove: removeMock,
  };
}

beforeEach(() => {
  useAnnotationsMock.mockReset();
  createMock.mockReset();
  updateMock.mockReset();
  removeMock.mockReset();
  createMock.mockResolvedValue(sampleAnnotation);
  updateMock.mockResolvedValue(sampleAnnotation);
  removeMock.mockResolvedValue(undefined);
  setHookReturn();
});

describe("AnnotationPanel", () => {
  it("renders existing annotations", () => {
    render(<AnnotationPanel traceId="trace-1" />);

    expect(screen.getByText("Annotations")).toBeInTheDocument();
    expect(screen.getByText("correctness", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("correct", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("local-user", { exact: false })).toBeInTheDocument();
  });

  it("shows an empty state when there are no annotations", () => {
    setHookReturn({ annotations: [] });
    render(<AnnotationPanel traceId="trace-1" />);
    expect(screen.getByText("No annotations yet")).toBeInTheDocument();
  });

  it("shows the error message from the hook", () => {
    setHookReturn({ error: "Could not load annotations" });
    render(<AnnotationPanel traceId="trace-1" />);
    expect(screen.getByText("Could not load annotations")).toBeInTheDocument();
  });

  it("passes the trace and span id to useAnnotations", () => {
    render(<AnnotationPanel traceId="trace-1" spanId="span-1" />);
    expect(useAnnotationsMock).toHaveBeenCalledWith(
      expect.objectContaining({ traceId: "trace-1", spanId: "span-1" }),
    );
  });

  it("re-queries with the selected type filter", async () => {
    render(<AnnotationPanel traceId="trace-1" />);

    await userEvent.selectOptions(screen.getByDisplayValue("All types"), "continuous");

    expect(useAnnotationsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "continuous" }),
    );
  });

  it("submits a new annotation using the default form values", async () => {
    render(<AnnotationPanel traceId="trace-1" />);

    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock).toHaveBeenCalledWith({
      trace_id: "trace-1",
      span_id: undefined,
      type: "categorical",
      key: "correctness",
      value: "correct",
      metadata: {
        source: "human",
        confidence: undefined,
        tags: [],
      },
    });
  });

  it("includes confidence and tags when provided", async () => {
    render(<AnnotationPanel traceId="trace-1" spanId="span-9" />);

    await userEvent.type(screen.getByPlaceholderText("0-1 confidence"), "0.75");
    await userEvent.type(
      screen.getByPlaceholderText("edge-case, failure, production"),
      "edge-case, prod",
    );
    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        span_id: "span-9",
        metadata: {
          source: "human",
          confidence: 0.75,
          tags: ["edge-case", "prod"],
        },
      }),
    );
  });

  it("enters edit mode, prefills the form, and updates the annotation", async () => {
    render(<AnnotationPanel traceId="trace-1" />);

    await userEvent.click(screen.getByRole("button", { name: "Edit correctness" }));

    expect(screen.getByText("Edit annotation")).toBeInTheDocument();
    const saveButton = screen.getByRole("button", { name: "Save" });
    expect(saveButton).toBeInTheDocument();

    await userEvent.click(saveButton);

    expect(updateMock).toHaveBeenCalledWith(
      "ann-1",
      expect.objectContaining({ key: "correctness", value: "correct" }),
    );
  });

  it("cancels editing and resets the form back to create mode", async () => {
    render(<AnnotationPanel traceId="trace-1" />);

    await userEvent.click(screen.getByRole("button", { name: "Edit correctness" }));
    expect(screen.getByText("Edit annotation")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByText("Create annotation")).toBeInTheDocument();
  });

  it("deletes an annotation", async () => {
    render(<AnnotationPanel traceId="trace-1" />);

    await userEvent.click(screen.getByRole("button", { name: "Delete correctness" }));

    expect(removeMock).toHaveBeenCalledWith("ann-1");
  });

  it("collapses and expands the existing annotations section", async () => {
    render(<AnnotationPanel traceId="trace-1" />);

    const sectionHeader = screen.getByRole("button", { name: /Existing annotations/ });
    expect(sectionHeader).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("correct", { selector: "p" })).toBeInTheDocument();

    await userEvent.click(sectionHeader);
    expect(sectionHeader).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("correct", { selector: "p" })).not.toBeInTheDocument();

    await userEvent.click(sectionHeader);
    expect(sectionHeader).toHaveAttribute("aria-expanded", "true");
    const article = screen.getByText("correctness", { selector: "span" }).closest("article")!;
    expect(within(article).getByText("correct", { selector: "p" })).toBeInTheDocument();
  });
});
