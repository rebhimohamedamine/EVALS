import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlaygroundTable } from "../PlaygroundTable";
import { OverviewPlayground } from "@/lib/mock-dashboard-data";

const rows: OverviewPlayground[] = [
  { id: "ov-pg-1", name: "RAG Experiment", createdBy: "Ahmed", lastUpdated: "6h ago" },
  {
    id: "ov-pg-2",
    name: "Customer Support Agent",
    createdBy: "Platform Team",
    lastUpdated: "1d ago",
  },
];

describe("PlaygroundTable", () => {
  it("renders column headers and rows", () => {
    render(<PlaygroundTable rows={rows} />);

    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.getByText("Created by")).toBeInTheDocument();
    expect(screen.getByText("Last updated")).toBeInTheDocument();

    expect(screen.getByText("RAG Experiment")).toBeInTheDocument();
    expect(screen.getByText("Ahmed")).toBeInTheDocument();
    expect(screen.getByText("Customer Support Agent")).toBeInTheDocument();
    expect(screen.getByText("Platform Team")).toBeInTheDocument();
  });

  it("renders headers only when there are no rows", () => {
    render(<PlaygroundTable rows={[]} />);

    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.queryByText("RAG Experiment")).not.toBeInTheDocument();
  });

  it("renders a loading skeleton instead of the table", () => {
    const { container } = render(<PlaygroundTable rows={rows} loading />);

    expect(screen.queryByText("RAG Experiment")).not.toBeInTheDocument();
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });
});
