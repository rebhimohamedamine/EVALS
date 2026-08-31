import { describe, expect, it } from "vitest";

import {
  createEmptyCsvColumnMapping,
  mapCsvTableToDatasetRows,
  readCsvTable,
  suggestCsvColumnMapping,
  stampDatasetVersionV1,
} from "../dataset-csv";

describe("readCsvTable", () => {
  it("reads headers and row cells without mapping", () => {
    const table = readCsvTable(`user_question,model_answer,ref
"What is 2+2?","4","easy"`);

    expect(table.headers).toEqual(["user_question", "model_answer", "ref"]);
    expect(table.rows[0]).toEqual(["What is 2+2?", "4", "easy"]);
  });

  it("does not enforce a hard row limit", () => {
    const header = "input,goldenOutput\n";
    const body = Array.from({ length: 1500 }, (_, index) => `"q${index}","a${index}"`).join("\n");
    const table = readCsvTable(header + body);

    expect(table.rows.length).toBe(1500);
  });
});

describe("suggestCsvColumnMapping", () => {
  it("only suggests exact fixed field header names", () => {
    const mapping = suggestCsvColumnMapping([
      "user_question",
      "input",
      "output",
      "goldenOutput",
      "context",
      "metadata",
    ]);

    expect(mapping.input).toBe(1);
    expect(mapping.output).toBe(2);
    expect(mapping.goldenOutput).toBe(3);
    expect(mapping.context).toBe(4);
    expect(mapping.metadata).toEqual([5]);
  });
});

describe("mapCsvTableToDatasetRows", () => {
  it("maps arbitrary CSV columns via explicit mapping", () => {
    const table = readCsvTable(`question,answer,notes
"What is 2+2?","4","easy"`);

    const result = mapCsvTableToDatasetRows(table, {
      input: 0,
      output: null,
      goldenOutput: 1,
      context: null,
      metadata: [2],
    });

    expect(result.rows[0]).toEqual({
      input: "What is 2+2?",
      goldenOutput: "4",
      metadata: { notes: "easy" },
    });
  });

  it("parses quoted commas and JSON metadata cells", () => {
    const table = readCsvTable(
      'input,goldenOutput,metadata\n"Row with, comma","answer","{""topic"":""sql""}"',
    );

    const result = mapCsvTableToDatasetRows(table, {
      input: 0,
      output: null,
      goldenOutput: 1,
      context: null,
      metadata: [2],
    });

    expect(result.rows[0]?.input).toBe("Row with, comma");
    expect(result.rows[0]?.metadata).toEqual({ topic: "sql" });
  });
});

describe("stampDatasetVersionV1", () => {
  it("stamps v1 version metadata on each row", () => {
    const stamped = stampDatasetVersionV1("ds-1", [
      { input: "q", goldenOutput: "a", metadata: { caseId: "c1" } },
    ]);

    expect(stamped[0]?.versionId).toBe("ds-1:v1");
    expect(stamped[0]?.metadata).toMatchObject({
      caseId: "c1",
      __datasetVersion: 1,
      __datasetVersionId: "ds-1:v1",
      __datasetVersionLabel: "v1",
    });
  });
});

describe("createEmptyCsvColumnMapping", () => {
  it("starts with all fields unmapped", () => {
    expect(createEmptyCsvColumnMapping()).toEqual({
      input: null,
      output: null,
      goldenOutput: null,
      context: null,
      metadata: [],
    });
  });
});
