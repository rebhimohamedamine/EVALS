import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { DatasetCsvColumnMapper } from "../DatasetCsvColumnMapper";
import {
  createEmptyCsvColumnMapping,
  readCsvTable,
  type DatasetCsvColumnMapping,
} from "@/lib/dataset-csv";

function MapperHarness({
  initialTable = readCsvTable("question,answer,notes,difficulty\nq,a,easy,hard"),
}: {
  initialTable?: ReturnType<typeof readCsvTable>;
}) {
  const [mapping, setMapping] = useState<DatasetCsvColumnMapping>(createEmptyCsvColumnMapping());

  return (
    <DatasetCsvColumnMapper
      table={initialTable}
      mapping={mapping}
      onMappingChange={setMapping}
    />
  );
}

describe("DatasetCsvColumnMapper", () => {
  it("links csv columns to dataset fields with arrow rows", async () => {
    const table = readCsvTable("question,answer,notes\nWhat is 2+2?,4,easy");

    render(<MapperHarness initialTable={table} />);

    expect(screen.getByTestId("csv-map-field-input")).toBeInTheDocument();
    expect(screen.getByTestId("csv-map-select-input")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByTestId("csv-map-select-input"), "0");

    expect(screen.getByTestId("csv-map-link-input-0")).toHaveTextContent("question");
    expect(screen.getByTestId("csv-map-arrow-input")).toBeInTheDocument();
  });

  it("allows multiple metadata column links", async () => {
    render(<MapperHarness />);

    await userEvent.click(screen.getByTestId("csv-map-metadata-add"));
    await userEvent.selectOptions(screen.getByTestId("csv-map-select-metadata-0"), "2");
    await userEvent.click(screen.getByTestId("csv-map-metadata-add"));
    await userEvent.selectOptions(screen.getByTestId("csv-map-select-metadata-1"), "3");

    expect(screen.getByTestId("csv-map-link-metadata-2")).toHaveTextContent("notes");
    expect(screen.getByTestId("csv-map-link-metadata-3")).toHaveTextContent("difficulty");
  });
});
