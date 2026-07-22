import type { Rubric } from "./index";

// Discrete 0-5 rubric (BEAVER-style query_decomposition_score), unlike every
// other judge rubric in this module which scores continuously on 0.0-1.0. The
// wire format stays 0.0-1.0 because parseJudgeResponse (configured-llm-judge-
// client.adapter.ts) hard-clamps `score` to [0,1] regardless of what's asked
// for — so the prompt instructs the model to pick one of the six anchors
// below, then divide its own choice by 5 before writing `score`, rather than
// writing the raw 0-5 integer.
export const QUERY_DECOMPOSITION_CRITERIA = `Score how closely the candidate SQL's query logic follows the given
step-by-step decomposition of the question, using these six anchors:

5 — Every step's tables, joins, filters, and aggregation are represented in a
    semantically equivalent way (naming, aliasing, or step order may differ).
4 — Nearly every step is represented; at most one minor step is missing or
    handled slightly differently, but the overall approach clearly matches.
3 — Roughly half the steps are represented; the general approach matches but
    some intermediate reasoning is skipped, merged, or altered.
2 — Only one or two steps are reflected; most of the intended reasoning is
    missing even if the final answer could still be coincidentally correct.
1 — Superficial resemblance only (e.g. touches the same tables) with no real
    correspondence to the decomposition's reasoning steps.
0 — No meaningful relationship to the decomposition (wrong tables entirely,
    or the candidate SQL is missing/unparseable).

Pick exactly one anchor (0-5), then set "score" to that anchor divided by 5
(so anchor 4 -> score 0.8, anchor 0 -> score 0.0). Put the chosen anchor
verbatim at the start of "reason", e.g. "anchor=4: ...".`;

export type QueryDecompositionPromptInput = {
  question: string;
  subSqlSteps: string[];
  candidateSql: string;
};

const QUERY_DECOMPOSITION_SYSTEM_MESSAGE = `You are a strict evaluation engine judging whether a candidate SQL query's
logic follows an expert's step-by-step decomposition of a natural-language
question.

Return a JSON object ONLY (no markdown, no extra text), matching this schema
exactly:
{
  "model": "<judge model name>",
  "overall_confidence": <number 0.0..1.0>,
  "metrics": [
    {
      "metric_name": "query_decomposition_score",
      "score": <number 0.0..1.0, see anchor mapping in the rubric>,
      "label": "pass" | "fail" | "uncertain",
      "reason": "<one short sentence starting with 'anchor=N: '>",
      "details": { "matched_steps": [<step indices covered>], "missing_steps": [<step indices not covered>] }
    }
  ]
}

Judge only the query's logic (tables/joins/filters/aggregation), not SQL
dialect, formatting, or aliasing choices. If the candidate SQL is empty or
does not parse, use anchor 0.`;

export function buildQueryDecompositionPrompt(
  input: QueryDecompositionPromptInput,
): { system: string; user: string } {
  const stepLines = input.subSqlSteps.map((step, index) => `${index + 1}. ${step}`);
  const user = [
    "Metric name: query_decomposition_score",
    "",
    "Question:",
    input.question || "<unknown>",
    "",
    "Expert step-by-step decomposition (sub-SQL steps):",
    ...stepLines,
    "",
    "Candidate SQL:",
    input.candidateSql || "<empty>",
    "",
    QUERY_DECOMPOSITION_CRITERIA,
  ].join("\n");

  return { system: QUERY_DECOMPOSITION_SYSTEM_MESSAGE, user };
}

export const QUERY_DECOMPOSITION_RUBRIC: Rubric = {
  id: "query_decomposition_v1",
  version: "1.0.0",
  taskType: "query_decomposition",
  metrics: [{ name: "query_decomposition_score" }],
  buildPrompt: (interaction) => {
    const payload = interaction.payload as Partial<QueryDecompositionPromptInput> | undefined;
    return buildQueryDecompositionPrompt({
      question: payload?.question ?? "",
      subSqlSteps: payload?.subSqlSteps ?? [],
      candidateSql: payload?.candidateSql ?? "",
    });
  },
};

// Used when a case has no author-annotated subSqlSteps: asks the judge model
// to decompose the golden SQL itself into steps, so query_decomposition_score
// can still run (against a synthetic reference) instead of being skipped.
const SQL_STEP_DECOMPOSITION_SYSTEM_MESSAGE = `You are decomposing a SQL query into an ordered list of natural-language
reasoning steps, for use as an expert reference when grading how well a
different candidate SQL query's logic matches this one.

Return a JSON object ONLY (no markdown, no extra text), matching this schema
exactly:
{
  "model": "<judge model name>",
  "overall_confidence": <number 0.0..1.0>,
  "metrics": [
    {
      "metric_name": "sql_decomposition_steps",
      "score": 1,
      "label": "pass",
      "reason": "<one short sentence>",
      "details": { "steps": ["<step 1>", "<step 2>", "..."] }
    }
  ]
}

Each step should name one logical operation (a filter, join, grouping,
aggregation, or ordering) in the order a person would reason through the
query, referencing the actual tables/columns/conditions used. Produce 2-6
steps. Do not restate the SQL verbatim and do not merge unrelated operations
into one step.`;

export type SqlStepDecompositionInput = {
  question: string;
  goldenSql: string;
};

export function buildSqlStepDecompositionPrompt(
  input: SqlStepDecompositionInput,
): { system: string; user: string } {
  const user = [
    "Question:",
    input.question || "<unknown>",
    "",
    "Golden SQL:",
    input.goldenSql,
  ].join("\n");

  return { system: SQL_STEP_DECOMPOSITION_SYSTEM_MESSAGE, user };
}

export const SQL_STEP_DECOMPOSITION_RUBRIC: Rubric = {
  id: "sql_step_decomposition_v1",
  version: "1.0.0",
  taskType: "sql_step_decomposition",
  metrics: [{ name: "sql_decomposition_steps" }],
  buildPrompt: (interaction) => {
    const payload = interaction.payload as Partial<SqlStepDecompositionInput> | undefined;
    return buildSqlStepDecompositionPrompt({
      question: payload?.question ?? "",
      goldenSql: payload?.goldenSql ?? "",
    });
  },
};
