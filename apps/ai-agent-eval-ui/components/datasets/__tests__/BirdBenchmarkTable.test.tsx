import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BirdBenchmarkTable } from "../BirdBenchmarkTable";
import type { DatasetExample } from "@/types/evaluation";

function buildExample(
  id: string,
  opts: {
    metadata?: Record<string, unknown>;
    input?: string;
    goldenOutput?: string;
    createdAt?: string;
  } = {},
): DatasetExample {
  return {
    id,
    datasetId: "ds-bird",
    versionId: null,
    input: opts.input ?? `Question for ${id}`,
    output: null,
    goldenOutput: opts.goldenOutput ?? "",
    groundTruth: undefined,
    context: null,
    metadata: opts.metadata ?? {},
    createdAt: opts.createdAt ?? "2024-01-01T00:00:00.000Z",
  };
}

const exampleEasy = buildExample("ex-easy", {
  metadata: {
    caseId: "case-100",
    birdDbId: "school_db",
    birdDifficulty: "easy",
    birdGoldenSql: "SELECT * FROM students",
    benchmarkId: "bench-1",
  },
  input:
    "[Evidence: Students table holds enrollment records]\nHow many students are enrolled?",
  createdAt: "2024-01-01T00:00:00.000Z",
});

const exampleHard = buildExample("ex-hard", {
  metadata: {
    caseId: "case-200",
    birdDbId: "hospital_db",
    birdDifficulty: "hard",
    birdGoldenSql:
      "SELECT department, COUNT(*) FROM patients GROUP BY department",
  },
  input: "How many patients are grouped by department?",
  createdAt: "2024-02-01T00:00:00.000Z",
});

describe("BirdBenchmarkTable", () => {
  it("renders summary cards and benchmark rows derived from examples", () => {
    render(
      <BirdBenchmarkTable datasetName="BIRD sample" examples={[exampleEasy, exampleHard]} />,
    );

    expect(screen.getByText("BIRD sample")).toBeInTheDocument();
    const totalCard = screen.getByText("Total examples").closest("div")!;
    expect(within(totalCard).getByText("2")).toBeInTheDocument(); // total examples
    const databasesCard = screen.getByText("Databases").closest("div")!;
    expect(within(databasesCard).getByText("2")).toBeInTheDocument(); // unique databases
    expect(screen.getByText("Easy 1 · Medium 0 · Hard 1")).toBeInTheDocument();
    const executionCard = screen.getByText("Execution pass rate").closest("div")!;
    expect(within(executionCard).getByText("Not run")).toBeInTheDocument();

    const dataRows = screen.getAllByRole("row").slice(1);
    expect(dataRows).toHaveLength(2);

    // Default sort is createdAt desc, so the newer (hospital) row comes first.
    const [hospitalRow, schoolRow] = dataRows;
    expect(within(hospitalRow!).getByText("case-200")).toBeInTheDocument();
    expect(within(hospitalRow!).getByText("Hard")).toBeInTheDocument();
    expect(within(hospitalRow!).getByText("Hospital Db")).toBeInTheDocument();
    expect(within(hospitalRow!).getByText("patients")).toBeInTheDocument();
    expect(within(hospitalRow!).getByText("Table")).toBeInTheDocument();

    expect(within(schoolRow!).getByText("case-100")).toBeInTheDocument();
    expect(within(schoolRow!).getByText("Easy")).toBeInTheDocument();
    expect(within(schoolRow!).getByText("School Db")).toBeInTheDocument();
    expect(within(schoolRow!).getByText("students")).toBeInTheDocument();
    expect(within(schoolRow!).getByText("Result set")).toBeInTheDocument();
  });

  it("renders the empty state when there are no examples", () => {
    render(<BirdBenchmarkTable datasetName="Empty dataset" examples={[]} />);

    expect(
      screen.getByText("No benchmark examples match the current filters."),
    ).toBeInTheDocument();
    expect(screen.getByText("Easy 0 · Medium 0 · Hard 0")).toBeInTheDocument();
  });

  it("filters rows via the search box", async () => {
    render(
      <BirdBenchmarkTable datasetName="BIRD sample" examples={[exampleEasy, exampleHard]} />,
    );

    await userEvent.type(
      screen.getByPlaceholderText("Search example id, question, SQL, tags"),
      "hospital",
    );

    const dataRows = screen.getAllByRole("row").slice(1);
    expect(dataRows).toHaveLength(1);
    expect(within(dataRows[0]!).getByText("case-200")).toBeInTheDocument();
  });

  it("filters rows via the difficulty select", async () => {
    render(
      <BirdBenchmarkTable datasetName="BIRD sample" examples={[exampleEasy, exampleHard]} />,
    );

    await userEvent.selectOptions(
      screen.getByDisplayValue("All difficulty"),
      "hard",
    );

    const dataRows = screen.getAllByRole("row").slice(1);
    expect(dataRows).toHaveLength(1);
    expect(within(dataRows[0]!).getByText("case-200")).toBeInTheDocument();
  });

  it("reorders rows when a sortable column header is clicked", async () => {
    const zulu = buildExample("row-zulu", {
      metadata: { caseId: "zulu", birdDbId: "zulu_db", birdDifficulty: "easy" },
      createdAt: "2024-01-01T00:00:00.000Z",
    });
    const mike = buildExample("row-mike", {
      metadata: { caseId: "mike", birdDbId: "mike_db", birdDifficulty: "medium" },
      createdAt: "2024-01-02T00:00:00.000Z",
    });
    const alpha = buildExample("row-alpha", {
      metadata: { caseId: "alpha", birdDbId: "alpha_db", birdDifficulty: "hard" },
      createdAt: "2024-01-03T00:00:00.000Z",
    });

    render(
      <BirdBenchmarkTable datasetName="Sort test" examples={[zulu, mike, alpha]} />,
    );

    // Default sort is createdAt desc: alpha (newest) first, zulu (oldest) last.
    let dataRows = screen.getAllByRole("row").slice(1);
    expect(within(dataRows[0]!).getByText("alpha")).toBeInTheDocument();
    expect(within(dataRows[2]!).getByText("zulu")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Example ID/i }));

    // Switching to the Example ID column sorts desc alphabetically by default.
    dataRows = screen.getAllByRole("row").slice(1);
    expect(within(dataRows[0]!).getByText("zulu")).toBeInTheDocument();
    expect(within(dataRows[2]!).getByText("alpha")).toBeInTheDocument();
  });

  it("toggles row selection via the row checkbox", async () => {
    render(
      <BirdBenchmarkTable datasetName="BIRD sample" examples={[exampleEasy, exampleHard]} />,
    );

    expect(screen.getByText("0 selected")).toBeInTheDocument();

    const dataRow = screen.getAllByRole("row").slice(1)[0]!;
    await userEvent.click(within(dataRow).getByRole("checkbox"));

    expect(screen.getByText("1 selected")).toBeInTheDocument();
  });

  it("expands a row to reveal the golden SQL and evidence panel", async () => {
    render(
      <BirdBenchmarkTable datasetName="BIRD sample" examples={[exampleEasy]} />,
    );

    expect(screen.queryByText("Golden SQL")).not.toBeInTheDocument();

    const dataRow = screen.getAllByRole("row").slice(1)[0]!;
    await userEvent.click(within(dataRow).getByText("School Db"));

    const goldenSqlContainer = screen.getByText("Golden SQL").closest("div")!;
    expect(within(goldenSqlContainer).getByText("SELECT * FROM students")).toBeInTheDocument();

    const evidenceContainer = screen
      .getByText("Evidence / context")
      .closest("div")!;
    expect(
      within(evidenceContainer).getByText(
        "Students table holds enrollment records",
      ),
    ).toBeInTheDocument();
  });

  it("paginates rows beyond the first page", async () => {
    const difficulties = ["easy", "medium", "hard"] as const;
    const examples = Array.from({ length: 12 }, (_, index) => {
      const day = index + 1;
      const paddedDay = String(day).padStart(2, "0");
      return buildExample(`row-${paddedDay}`, {
        metadata: {
          caseId: `case-${paddedDay}`,
          birdDbId: `db_${paddedDay}`,
          birdDifficulty: difficulties[index % difficulties.length],
        },
        createdAt: `2024-01-${paddedDay}T00:00:00.000Z`,
      });
    });

    render(<BirdBenchmarkTable datasetName="Paged" examples={examples} />);

    // Default sort createdAt desc: newest (day 12) first, oldest (day 01) last.
    expect(screen.getAllByRole("row")).toHaveLength(11); // header + 10 rows
    expect(screen.queryByText("case-01")).not.toBeInTheDocument();

    const previousButton = screen.getByRole("button", { name: /Previous/i });
    expect(previousButton).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: /Next/i }));

    expect(screen.getByText("case-01")).toBeInTheDocument();
    expect(screen.queryByText("case-12")).not.toBeInTheDocument();
  });
});
