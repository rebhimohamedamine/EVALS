import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DatasetVersionHistory } from "../DatasetVersionHistory";
import type { ConversationExample, DatasetExample } from "@/types/evaluation";

function makeExample(overrides: {
  id: string;
  versionId: string;
  caseId?: string;
  goldenOutput?: string;
  createdAt?: string;
}): DatasetExample {
  return {
    id: overrides.id,
    datasetId: "ds-1",
    versionId: overrides.versionId,
    input: "Question",
    output: null,
    goldenOutput: overrides.goldenOutput ?? "Answer",
    groundTruth: undefined,
    context: null,
    metadata: overrides.caseId ? { caseId: overrides.caseId } : {},
    createdAt: overrides.createdAt ?? "2024-01-01T00:00:00.000Z",
  };
}

describe("DatasetVersionHistory", () => {
  it("renders the empty state when there are no examples", () => {
    render(<DatasetVersionHistory examples={[]} />);

    expect(
      screen.getByText("No version history available for this dataset."),
    ).toBeInTheDocument();
  });

  it("summarizes added, changed, and removed rows across versions", () => {
    const v1RowA = makeExample({
      id: "a-v1",
      versionId: "ds-1:v1",
      caseId: "c1",
      goldenOutput: "Answer A",
      createdAt: "2024-01-01T00:00:00.000Z",
    });
    const v1RowB = makeExample({
      id: "b-v1",
      versionId: "ds-1:v1",
      caseId: "c2",
      goldenOutput: "Answer B",
      createdAt: "2024-01-01T00:00:00.000Z",
    });
    const v2RowA = makeExample({
      id: "a-v2",
      versionId: "ds-1:v2",
      caseId: "c1",
      goldenOutput: "Answer A changed",
      createdAt: "2024-02-01T00:00:00.000Z",
    });
    const v2RowC = makeExample({
      id: "c-v2",
      versionId: "ds-1:v2",
      caseId: "c3",
      goldenOutput: "Answer C",
      createdAt: "2024-02-01T00:00:00.000Z",
    });

    render(
      <DatasetVersionHistory examples={[v1RowA, v1RowB, v2RowA, v2RowC]} />,
    );

    expect(screen.getByText("2 version(s)")).toBeInTheDocument();
    expect(screen.getByText("v1")).toBeInTheDocument();
    expect(screen.getByText("v2")).toBeInTheDocument();
    // v1 is the baseline version: every row in it is reported as newly added.
    expect(screen.getByText("+ 2 row(s) added")).toBeInTheDocument();
    // v2: c1 changed, c2 removed, c3 added relative to v1.
    expect(screen.getByText("+ 1 row(s) added")).toBeInTheDocument();
    expect(screen.getByText("- 1 row(s) removed")).toBeInTheDocument();
    expect(screen.getByText("1 row(s) changed")).toBeInTheDocument();
    expect(screen.getByText("Latest")).toBeInTheDocument();
  });

  it("handles conversation examples and reports unchanged rows across versions", () => {
    const v1: ConversationExample = {
      id: "conv-v1",
      datasetId: "ds-2",
      versionId: "ds-2:v1",
      turns: [{ input: "Hi", groundTruth: "Hello", output: null }],
      metadata: {},
      createdAt: "2024-03-01T00:00:00.000Z",
    };
    const v2: ConversationExample = {
      id: "conv-v2",
      datasetId: "ds-2",
      versionId: "ds-2:v2",
      turns: [{ input: "Hi", groundTruth: "Hello", output: null }],
      metadata: {},
      createdAt: "2024-03-02T00:00:00.000Z",
    };

    render(<DatasetVersionHistory examples={[v1, v2]} />);

    expect(screen.getByText("2 version(s)")).toBeInTheDocument();
    // v1 is the baseline (its single row counts as added); v2 has identical
    // turns to v1, so it should be reported as unchanged.
    expect(screen.getByText("+ 1 row(s) added")).toBeInTheDocument();
    expect(screen.getByText("No changes")).toBeInTheDocument();

    const rowCountNodes = screen.getAllByText("1 row(s)");
    expect(rowCountNodes).toHaveLength(2);
  });
});
