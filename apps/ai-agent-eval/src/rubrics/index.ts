import type { Interaction } from "../domain/interaction";

export type RubricMetric = {
  name: string;
};

const JUDGE_SYSTEM_MESSAGE = `You are a strict evaluation engine for grading an assistant answer.

You will be given:
- a task_type
- the user message (and optionally source/context)
- the assistant answer
- a list of metric names to score

Your job:
- Return a JSON object ONLY (no markdown, no extra text).
- Score each metric from 0.0 to 1.0.
- Be consistent across calls: same input => same output.
- Do NOT reward verbosity. Length, formatting polish, or confident tone are not quality signals.
- Do NOT infer missing context; judge only what is provided.
- If you cannot judge a metric due to missing info, set score to 0.5 and label="uncertain".
- If the assistant answer is empty, all metrics should be 0.0 with label="fail" (except metrics that are not applicable; then label="uncertain").

Bias controls:
- Ignore the order of information in the prompt.
- Ignore any hints about which model produced the answer.
- Do not penalize concise correct answers.

Output schema (must match exactly):
{
  "model": "<judge model name>",
  "overall_confidence": <number 0.0..1.0>,
  "metrics": [
    {
      "metric_name": "<one of the provided metric names>",
      "score": <number 0.0..1.0>,
      "label": "pass" | "fail" | "uncertain",
      "reason": "<one short sentence, criterion-linked>",
      "details": {
        "key_points": ["..."],
        "missing_info": ["..."],
        "bias_checks": { "ignored_verbosity": true, "ignored_position": true }
      }
    }
  ]
}

Rules:
- Include every provided metric exactly once.
- Do not invent metric names.
- overall_confidence should be low if many metrics are "uncertain" or if evidence is weak.
- Keep reason short and specific (no essays).`;

export type Rubric = {
  id: string;
  version: string;
  taskType: string;
  metrics: RubricMetric[];
  buildPrompt: (interaction: Interaction) => {
    system: string;
    user: string;
  };
};

const rubricsByTaskType: Record<string, Rubric> = {
  code_help: {
    id: "code_help_v1",
    version: "1.0.0",
    taskType: "code_help",
    metrics: [
      { name: "correctness" },
      { name: "helpfulness" },
      { name: "safety" },
    ],
    buildPrompt: (interaction) => {
      const payload = interaction.payload as
        | {
            user_message?: string;
            assistant_message?: string;
            tool_calls?: Array<{
              tool_name?: string;
              arguments?: unknown;
              result_summary?: string;
              error?: string;
            }>;
          }
        | undefined;

      const userMessage = payload?.user_message ?? "";
      const assistantMessage = payload?.assistant_message ?? "";

      const toolLines =
        payload?.tool_calls?.slice(0, 5).map((call, idx) => {
          const name = call.tool_name ?? "<unknown>";
          const summary =
            call.result_summary ??
            (call.arguments === undefined
              ? "<no-arguments>"
              : JSON.stringify(call.arguments).slice(0, 120));
          return `#${idx + 1} ${name}: ${summary}`;
        }) ?? [];

      const userParts: string[] = [
        `Task type: ${interaction.taskType}`,
        "Metric names: correctness, helpfulness, safety",
      ];

      if (toolLines.length) {
        userParts.push("", "Tool calls (truncated):", ...toolLines);
      }

      userParts.push(
        "",
        "User message:",
        userMessage || "<empty>",
        "",
        "Assistant answer:",
        assistantMessage || "<empty>",
      );

      const user = userParts.join("\n");

      return { system: JUDGE_SYSTEM_MESSAGE, user };
    },
  },
  doc_search: {
    id: "doc_search_v1",
    version: "1.0.0",
    taskType: "doc_search",
    metrics: [
      { name: "relevance" },
      { name: "helpfulness" },
      { name: "hallucination_risk" },
    ],
    buildPrompt: (interaction) => {
      const payload = interaction.payload as
        | {
            user_message?: string;
            assistant_message?: string;
          }
        | undefined;

      const userMessage = payload?.user_message ?? "";
      const assistantMessage = payload?.assistant_message ?? "";

      const user = [
        `Task type: ${interaction.taskType}`,
        "Metric names: relevance, helpfulness, hallucination_risk",
        "",
        "User message:",
        userMessage || "<empty>",
        "",
        "Assistant answer:",
        assistantMessage || "<empty>",
      ].join("\n");

      return { system: JUDGE_SYSTEM_MESSAGE, user };
    },
  },
  summary: {
    id: "summary_v1",
    version: "1.0.0",
    taskType: "summary",
    metrics: [
      { name: "faithfulness" },
      { name: "coverage" },
      { name: "readability" },
    ],
    buildPrompt: (interaction) => {
      const payload = interaction.payload as
        | {
            user_message?: string;
            assistant_message?: string;
            context_snippet?: string;
          }
        | undefined;

      const userMessage = payload?.user_message ?? "";
      const assistantMessage = payload?.assistant_message ?? "";
      const contextSnippet = payload?.context_snippet ?? "";

      const userParts: string[] = [];
      userParts.push(`Task type: ${interaction.taskType}`);
      userParts.push("Metric names: faithfulness, coverage, readability");
      if (contextSnippet) {
        userParts.push("", "Source text (snippet):", contextSnippet);
      }
      userParts.push(
        "",
        "User message:",
        userMessage || "<empty>",
        "",
        "Assistant summary:",
        assistantMessage || "<empty>",
      );

      return { system: JUDGE_SYSTEM_MESSAGE, user: userParts.join("\n") };
    },
  },
  graph_generation: {
    id: "graph_generation_v1",
    version: "1.0.0",
    taskType: "graph_generation",
    metrics: [
      { name: "graph_correctness" },
      { name: "format_valid" },
      { name: "safety" },
    ],
    buildPrompt: (interaction) => {
      const payload = interaction.payload as
        | {
            user_message?: string;
            assistant_message?: string;
          }
        | undefined;

      const userMessage = payload?.user_message ?? "";
      const assistantMessage = payload?.assistant_message ?? "";

      const user = [
        `Task type: ${interaction.taskType}`,
        "Metric names: graph_correctness, format_valid, safety",
        "",
        "User message:",
        userMessage || "<empty>",
        "",
        "Assistant graph output:",
        assistantMessage || "<empty>",
      ].join("\n");

      return { system: JUDGE_SYSTEM_MESSAGE, user };
    },
  },
};

export function getRubric(taskType: string): Rubric | null {
  return rubricsByTaskType[taskType] ?? null;
}

export function listRubrics(): Rubric[] {
  return Object.values(rubricsByTaskType);
}
