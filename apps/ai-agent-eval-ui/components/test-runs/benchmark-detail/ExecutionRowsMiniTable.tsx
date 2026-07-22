export function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function ExecutionRowsMiniTable({
  label,
  rows,
  totalCount,
}: {
  label: string;
  rows: Array<Record<string, unknown>>;
  totalCount: number;
}) {
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
  return (
    <div className="min-w-0">
      <p className="font-semibold text-gray-200">{label}</p>
      {rows.length === 0 ? (
        <p className="mt-1 text-gray-400">No rows</p>
      ) : (
        <div className="mt-1 max-h-40 overflow-y-auto overflow-x-auto">
          <table className="w-full border-collapse text-left font-mono">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} className="border-b border-gray-700 py-1 pr-3 font-medium text-gray-400">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {columns.map((column) => (
                    <td key={column} className="border-b border-gray-800 py-1 pr-3 text-gray-100">
                      {formatCellValue(row[column])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {totalCount > rows.length ? (
        <p className="mt-1 text-gray-400">
          +{totalCount - rows.length} more row{totalCount - rows.length === 1 ? "" : "s"}
        </p>
      ) : null}
    </div>
  );
}
