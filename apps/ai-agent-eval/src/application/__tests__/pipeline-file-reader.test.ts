import { Buffer } from "node:buffer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import * as xlsx from "xlsx";

import type { EvalPipelineNode } from "../../domain/nocode-pipeline";
import { executePipelineFileReader } from "../pipeline-file-reader";

const temporaryDirectories: string[] = [];

async function temporaryFile(name: string, contents: string | Buffer) {
  const directory = await mkdtemp(join(tmpdir(), "pipeline-file-reader-"));
  temporaryDirectories.push(directory);
  const path = join(directory, name);
  await writeFile(path, contents);
  return path;
}

function fileReaderNode(config: Record<string, unknown>): EvalPipelineNode {
  return {
    id: "file-reader",
    type: "file_reader",
    label: "File reader",
    config,
  };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("executePipelineFileReader", () => {
  it("reads quoted CSV rows and preserves the header names", async () => {
    const path = await temporaryFile(
      "examples.csv",
      'name,question\n"Ada","Hello, world"\n"Lin","Line one\nLine two"\n',
    );

    const result = await executePipelineFileReader(
      fileReaderNode({
        fileType: "csv",
        location: path,
        delimiter: ",",
        hasHeader: true,
      }),
    );

    expect(result.columns).toEqual(["name", "question"]);
    expect(result.rows).toEqual([
      { name: "Ada", question: "Hello, world" },
      { name: "Lin", question: "Line one\nLine two" },
    ]);
  });

  it("reads JSON rows and applies the configured row limit", async () => {
    const path = await temporaryFile(
      "examples.json",
      JSON.stringify({ rows: [{ id: 1 }, { id: 2 }, { id: 3 }] }),
    );

    const result = await executePipelineFileReader(
      fileReaderNode({
        fileType: "json",
        location: path,
        maxRows: 2,
      }),
    );

    expect(result.rows).toEqual([{ id: 1 }, { id: 2 }]);
    expect(result.rowCount).toBe(2);
    expect(result.truncated).toBe(true);
  });

  it("reads a selected Excel sheet", async () => {
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(
      workbook,
      xlsx.utils.json_to_sheet([{ name: "Ignored" }]),
      "First",
    );
    xlsx.utils.book_append_sheet(
      workbook,
      xlsx.utils.json_to_sheet([{ name: "Selected", score: 0.9 }]),
      "Results",
    );
    const path = await temporaryFile(
      "examples.xlsx",
      xlsx.write(workbook, { type: "buffer", bookType: "xlsx" }),
    );

    const result = await executePipelineFileReader(
      fileReaderNode({
        fileType: "excel",
        location: path,
        sheetName: "Results",
      }),
    );

    expect(result.rows).toEqual([{ name: "Selected", score: 0.9 }]);
    expect(result.source.sheetName).toBe("Results");
  });
});
