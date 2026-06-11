declare module "xlsx" {
  type Buffer = import("node:buffer").Buffer;

  export type WorkBook = {
    SheetNames: string[];
    Sheets: Record<string, unknown>;
  };

  export function read(data: Buffer, options: { type: "buffer" }): WorkBook;

  export const utils: {
    sheet_to_json<T extends Record<string, unknown>>(
      sheet: unknown,
      options: { defval: null; raw: true },
    ): T[];
    book_new(): WorkBook;
    book_append_sheet(workbook: WorkBook, sheet: unknown, name: string): void;
    json_to_sheet(rows: Array<Record<string, unknown>>): unknown;
  };

  export function write(
    workbook: WorkBook,
    options: { type: "buffer"; bookType: "xlsx" },
  ): Buffer;
}
