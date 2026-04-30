import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConversationExample, DatasetExample } from "@/types/evaluation";

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

function readMetadataText(metadata: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function readSingleTurnReference(example: DatasetExample) {
  return (
    example.goldenOutput ||
    readMetadataText(example.metadata, ["goldenSql", "goldenInsight", "expectedBehavior"]) ||
    "-"
  );
}

export function SingleTurnExamplesTable({
  title,
  examples,
}: {
  title: string;
  examples: DatasetExample[];
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-200 px-5 py-4">
        <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
        <p className="mt-1 text-sm text-gray-600">{examples.length.toLocaleString()} example(s)</p>
      </div>

      <Table>
        <TableHeader>
          <TableRow className="hover:bg-white">
            <TableHead>Input</TableHead>
            <TableHead>Reference</TableHead>
            <TableHead>Case</TableHead>
            <TableHead>Created</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {examples.length > 0 ? (
            examples.map((example) => {
              const caseId = readMetadataText(example.metadata, ["caseId", "domain"]);
              const difficulty = readMetadataText(example.metadata, ["difficulty"]);

              return (
                <TableRow key={example.id}>
                  <TableCell className="max-w-[360px] text-gray-800">{example.input}</TableCell>
                  <TableCell className="max-w-[420px] text-gray-700">{readSingleTurnReference(example)}</TableCell>
                  <TableCell className="text-gray-700">
                    <div className="flex flex-wrap gap-2">
                      {caseId ? <Badge className="rounded-full bg-gray-100 text-gray-700">{caseId}</Badge> : null}
                      {difficulty ? (
                        <Badge className="rounded-full bg-amber-100 text-amber-700">{difficulty}</Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-gray-600">{formatTimestamp(example.createdAt)}</TableCell>
                </TableRow>
              );
            })
          ) : (
            <TableRow>
              <TableCell colSpan={4} className="h-24 text-center text-sm text-gray-500">
                No examples were found for this dataset.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </section>
  );
}

export function ConversationExamplesList({
  title,
  examples,
}: {
  title: string;
  examples: ConversationExample[];
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-200 px-5 py-4">
        <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
        <p className="mt-1 text-sm text-gray-600">{examples.length.toLocaleString()} conversation example(s)</p>
      </div>

      <div className="space-y-4 px-5 py-5">
        {examples.length > 0 ? (
          examples.map((example, exampleIndex) => {
            const caseId = readMetadataText(example.metadata, ["caseId"]);

            return (
              <article key={example.id} className="rounded-xl border border-gray-200 bg-gray-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900">Conversation {exampleIndex + 1}</h3>
                    <p className="mt-1 text-xs text-gray-500">{formatTimestamp(example.createdAt)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {caseId ? <Badge className="rounded-full bg-gray-100 text-gray-700">{caseId}</Badge> : null}
                    <Badge className="rounded-full bg-violet-100 text-violet-700">
                      {example.turns.length} turns
                    </Badge>
                  </div>
                </div>

                <div className="mt-4 space-y-3">
                  {example.turns.map((turn, turnIndex) => (
                    <div key={`${example.id}-${turnIndex}`} className="rounded-lg border border-gray-200 bg-white p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Turn {turnIndex + 1}</p>
                      <div className="mt-3 grid gap-3 lg:grid-cols-2">
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">User message</p>
                          <p className="mt-2 text-sm leading-6 text-gray-900">{turn.userMessage}</p>
                        </div>
                        <div className="rounded-lg border border-gray-200 bg-white p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Golden response</p>
                          <p className="mt-2 text-sm leading-6 text-gray-700">{turn.goldenResponse || "-"}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            );
          })
        ) : (
          <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
            No conversation examples were found for this dataset.
          </div>
        )}
      </div>
    </section>
  );
}
