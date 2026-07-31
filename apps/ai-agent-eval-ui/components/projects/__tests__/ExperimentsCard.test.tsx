import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ExperimentsCard } from "../ExperimentsCard";
import { ExperimentSummary } from "@/types/observability";

const experiments: ExperimentSummary[] = [
  {
    id: "exp-1",
    name: "Baseline Sweep",
    model: "gpt-4o-mini",
    dataset: "Policy QA",
    status: "completed",
    score: 0.873,
    traces: 12450,
    sessions: 512,
    spans: 98234,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "exp-2",
    name: "Safety Check",
    model: "claude-3",
    dataset: "Safety",
    status: "running",
    score: 0.5,
    traces: 20,
    sessions: 5,
    spans: 80,
    createdAt: "2026-01-02T00:00:00.000Z",
  },
  {
    id: "exp-3",
    name: "Recovery Test",
    model: "gpt-3.5",
    dataset: "Recovery",
    status: "failed",
    score: 0.12,
    traces: 3,
    sessions: 1,
    spans: 9,
    createdAt: "2026-01-03T00:00:00.000Z",
  },
];

describe("ExperimentsCard", () => {
  it("renders a table row per experiment with formatted values", () => {
    render(<ExperimentsCard experiments={experiments} />);

    expect(screen.getByText("Baseline Sweep")).toBeInTheDocument();
    expect(screen.getByText("gpt-4o-mini")).toBeInTheDocument();
    expect(screen.getByText("87%")).toBeInTheDocument();
    expect(screen.getByText("12,450")).toBeInTheDocument();
    expect(screen.getByText("512")).toBeInTheDocument();
    expect(screen.getByText("98,234")).toBeInTheDocument();
  });

  it("renders the empty state with actions when there are no experiments", () => {
    render(<ExperimentsCard experiments={[]} />);

    expect(screen.getByText("No experiments yet")).toBeInTheDocument();
    expect(
      screen.getByText("Evaluate your AI agent using datasets and metrics."),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Create Experiment" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "View Docs" })).toBeInTheDocument();
  });

  it("renders a loading skeleton instead of the table", () => {
    const { container } = render(<ExperimentsCard experiments={experiments} loading />);

    expect(screen.queryByText("Baseline Sweep")).not.toBeInTheDocument();
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });
});
