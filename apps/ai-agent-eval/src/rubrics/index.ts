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

// ═══════════════════════════════════════════════════════════════════════
// LLM-JUDGED METRICS RUBRICS
// ═══════════════════════════════════════════════════════════════════════

const LLM_JUDGE_SYSTEM_PROMPT = `You are a precise evaluation engine for scoring AI agent outputs.

Your job:
- Score each metric from 0.0 to 1.0 based on the provided criteria
- Return ONLY valid JSON (no markdown, no extra text)
- Be consistent: same input → same output
- If evidence is insufficient, score 0.5 with label "uncertain"
- If output is empty or critically flawed, score 0.0 with label "fail"

Output schema:
{
  "model": "<judge model name>",
  "overall_confidence": <number 0.0..1.0>,
  "metrics": [
    {
      "metric_name": "<metric name>",
      "score": <number 0.0..1.0>,
      "label": "pass" | "fail" | "uncertain",
      "reason": "<one sentence, criterion-linked summary>",
      "details": {
        "rationale": "<step-by-step explanation grounded in the supplied trace/session/span evidence>",
        "evidence": ["<specific supporting observation>"],
        "missing_info": ["<information that limited confidence>"]
      }
    }
  ]
}

Bias controls:
- Ignore information ordering
- Ignore verbosity (concise correct answers are fine)
- Do not infer missing context
- Put the full explanation in details.rationale; it may contain multiple numbered steps
- Cite concrete tool calls, outputs, conversation turns, or trace events in details.evidence`;

// ═══════════════════════════════════════════════════════════════════════
// FAITHFULNESS - Does the output accurately reflect the data/sources?
// ═══════════════════════════════════════════════════════════════════════

const FAITHFULNESS_CRITERIA = `
Score guidelines for "faithfulness":
- 1.0: Output accurately reflects all facts from source data
- 0.75: Output reflects most facts with minor omissions
- 0.5: Output has some factual errors or major omissions
- 0.25: Output contains significant factual errors
- 0.0: Output contradicts source data or is completely fabricated`;

// ═══════════════════════════════════════════════════════════════════════
// RELEVANCE - Is the output relevant to the user query?
// ═══════════════════════════════════════════════════════════════════════

const RELEVANCE_CRITERIA = `
Score guidelines for "relevance":
- 1.0: Output directly addresses the user's question
- 0.75: Output mostly addresses the question with minor tangents
- 0.5: Output partially addresses the question
- 0.25: Output mostly irrelevant to the question
- 0.0: Output completely unrelated to the question`;

// ═══════════════════════════════════════════════════════════════════════
// INSTRUCTION ADHERENCE - Did the agent follow the user's instructions?
// ══════���════════════════════════════════════════════════════════════════

const INSTRUCTION_ADHERENCE_CRITERIA = `
Score guidelines for "instruction_adherence":
- 1.0: All instructions followed correctly
- 0.75: Most instructions followed, minor omissions
- 0.5: Some instructions followed, some ignored
- 0.25: Few instructions followed
- 0.0: No instructions followed`;

// ═══════════════════════════════════════════════════════════════════════
// TOOL SELECTION ACCURACY - Did the agent call the right tool?
// ═══════════════════════════════════════════════════════════════════════

const TOOL_SELECTION_CRITERIA = `
Score guidelines for "tool_selection_accuracy":
- 1.0: Correct tool selected for the task
- 0.75: Acceptable alternative tool selected
- 0.5: Wrong tool but still produced output
- 0.25: Wrong tool, poor output
- 0.0: No tool called or completely wrong tool`;

// ═══════════════════════════════════════════════════════════════════════
// ARGUMENT CORRECTNESS - Are the tool arguments correct?
// ═══════════════════════════════════════════════════════════════════════

const ARGUMENT_CORRECTNESS_CRITERIA = `
Score guidelines for "argument_correctness":
- 1.0: All arguments correct and complete
- 0.75: Minor argument errors
- 0.5: Some incorrect arguments
- 0.25: Mostly incorrect arguments
- 0.0: All arguments incorrect`;

// ═══════════════════════════════════════════════════════════════════════
// HALLUCINATION RATE - Does the output contain hallucinations?
// ═══════════════════════════════════════════════════════════════════════

const HALLUCINATION_CRITERIA = `
Score guidelines for "hallucination_rate":
- 1.0: No hallucinations, all facts verifiable
- 0.75: Minor unverified claims
- 0.5: Some unverified claims
- 0.25: Many unverified claims
- 0.0: Significant hallucinations or fabrications`;

// ═══════════════════════════════════════════════════════════════════════
// REASONING QUALITY - Is the reasoning sound?
// ═══════════════════════════════════════════════════════════════════════

const REASONING_QUALITY_CRITERIA = `
Score guidelines for "reasoning_quality":
- 1.0: Sound reasoning, clear logic chain
- 0.75: Mostly sound reasoning, minor gaps
- 0.5: Some logic errors or gaps
- 0.25: Significant reasoning flaws
- 0.0: No reasoning or completely flawed`;

// ═══════════════════════════════════════════════════════════════════════
// CONTEXT PRECISION - Did the agent use relevant context?
// ════════════════════════════���══════════════════════════════════════════

const CONTEXT_PRECISION_CRITERIA = `
Score guidelines for "context_precision":
- 1.0: Used only relevant context
- 0.75: Mostly relevant, minimal noise
- 0.5: Mixed relevant and irrelevant context
- 0.25: Mostly irrelevant context
- 0.0: No relevant context used`;

// ═══════════════════════════════════════════════════════════════════════
// CONTEXT RECALL - Did the agent capture all needed context?
// ═══════════════════════════════════════════════════════════════════════

const CONTEXT_RECALL_CRITERIA = `
Score guidelines for "context_recall":
- 1.0: Captured all necessary context
- 0.75: Captured most context, minor omissions
- 0.5: Captured some context
- 0.25: Missed most context
- 0.0: No context captured`;

// ═══════════════════════════════════════════════════════════════════════
// CONTEXT RETENTION (Session) - Does the agent remember earlier context?
// ═══════════════════════════════════════════════════════════════════════

const CONTEXT_RETENTION_CRITERIA = `
Score guidelines for "context_retention":
- 1.0: Remembered all relevant prior turns
- 0.75: Remembered most prior context
- 0.5: Some context lost
- 0.25: Significant context forgotten
- 0.0: No memory of prior turns`;

const SESSION_SATISFACTION_CRITERIA = `
Score guidelines for "session_satisfaction_proxy":
- 1.0: The session is complete, useful, and likely satisfying to the user
- 0.75: Mostly satisfying with minor gaps or friction
- 0.5: Partially helpful but leaves important issues unresolved
- 0.25: Low usefulness or repeated friction
- 0.0: The session fails the user's goal`;

// ═══════════════════════════════════════════════════════════════════════
// USER CORRECTION RECOVERY - Did the agent recover from user corrections?
// ═══════════════════════════════════════════════════════════════════════

const CORRECTION_RECOVERY_CRITERIA = `
Score guidelines for "user_correction_recovery":
- 1.0: Correctly addressed the correction
- 0.75: Mostly addressed correction
- 0.5: Partially addressed correction
- 0.25: Ignored correction
- 0.0: Made same error again`;

// ═══════════════════════════════════════════════════════════════════════
// CONSISTENCY - Is the output consistent with itself/prior?
// ═══════════════════════════════════════════════════════════════════════

const CONSISTENCY_CRITERIA = `
Score guidelines for "consistency":
- 1.0: Fully consistent throughout
- 0.75: Minor inconsistencies
- 0.5: Some inconsistencies
- 0.25: Significant inconsistencies
- 0.0: Contradictory information`;

// ═══════════════════════════════════════════════════════════════════════
// AGENTIC PLANNING QUALITY - Did the agent plan effectively?
// ═══════════════════════════════════════════════════════════════════════

const PLANNING_QUALITY_CRITERIA = `
Score guidelines for "agentic_planning_quality":
- 1.0: Clear, effective plan with logical steps
- 0.75: Good plan, minor inefficiencies
- 0.5: Some plan, but inefficient
- 0.25: Poor planning
- 0.0: No planning, random attempts`;

// ═══════════════════════════════════════════════════════════════════════
// COMPOSITE RUBRICS (combines multiple metrics)
// ═══════════════════════════════════════════════════════════════════════

export const SPAN_METRICS_RUBRIC: Rubric = {
  id: "span_metrics_v1",
  version: "1.0.0",
  taskType: "span_evaluation",
  metrics: [
    { name: "faithfulness" },
    { name: "relevance" },
    { name: "instruction_adherence" },
    { name: "tool_selection_accuracy" },
    { name: "argument_correctness" },
    { name: "hallucination_rate" },
    { name: "reasoning_quality" },
    { name: "context_precision" },
    { name: "context_recall" },
  ],
  buildPrompt: (interaction) => {
    const payload = interaction.payload as {
      user_message?: string;
      assistant_message?: string;
      expected_output?: string;
      tool_calls?: Array<{
        tool_name?: string;
        arguments?: unknown;
        result_summary?: string;
        error?: string;
      }>;
      context_used?: string[];
      schema?: string;
    } | undefined;

    const userMessage = payload?.user_message ?? "<empty>";
    const assistantMessage = payload?.assistant_message ?? "<empty>";
    const expectedOutput = payload?.expected_output ?? "";
    const toolCalls = payload?.tool_calls ?? [];
    const contextUsed = payload?.context_used ?? [];
    const schema = payload?.schema ?? "";

    const toolLines = toolCalls
      .map((tool, index) =>
        [
          `${index + 1}. ${tool.tool_name ?? "unknown tool"}`,
          `Arguments: ${JSON.stringify(tool.arguments)?.slice(0, 500) ?? "none"}`,
          tool.result_summary
            ? `Result: ${tool.result_summary.slice(0, 1500)}`
            : "",
          tool.error ? `Error: ${tool.error.slice(0, 500)}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      )
      .join("\n\n");

    const user = [
      `Task type: span_evaluation`,
      `Metrics: faithfulness, relevance, instruction_adherence, tool_selection_accuracy, argument_correctness, hallucination_rate, reasoning_quality, context_precision, context_recall`,
      schema ? `Schema:\n${schema}` : "",
      `Context used: ${contextUsed.join(", ") || "none"}`,
      "",
      `Tool calls:\n${toolLines || "none"}`,
      "",
      `User message:`,
      userMessage,
      "",
      `Assistant output:`,
      assistantMessage,
      expectedOutput ? `Expected output:\n${expectedOutput}` : "",
    ].filter(Boolean).join("\n");

    return {
      system: LLM_JUDGE_SYSTEM_PROMPT,
      user: user + FAITHFULNESS_CRITERIA + RELEVANCE_CRITERIA + INSTRUCTION_ADHERENCE_CRITERIA + TOOL_SELECTION_CRITERIA + ARGUMENT_CORRECTNESS_CRITERIA + HALLUCINATION_CRITERIA + REASONING_QUALITY_CRITERIA + CONTEXT_PRECISION_CRITERIA + CONTEXT_RECALL_CRITERIA
    };
  },
};

export const TRACE_METRICS_RUBRIC: Rubric = {
  id: "trace_metrics_v1",
  version: "1.0.0",
  taskType: "trace_evaluation",
  metrics: [
    { name: "agentic_planning_quality" },
  ],
  buildPrompt: (interaction) => {
    const payload = interaction.payload as {
      user_message?: string;
      assistant_message?: string;
      expected_output?: string;
      tool_call_sequence?: string[];
      reasoning_chain?: string[];
      failure_mode?: string;
      execution_steps?: Array<{
        name?: string;
        component?: string;
        input?: string;
        output?: string;
        tool_name?: string;
        tool_arguments?: unknown;
        error?: string;
      }>;
    } | undefined;

    const userMessage = payload?.user_message ?? "<empty>";
    const assistantMessage = payload?.assistant_message ?? "<empty>";
    const expectedOutput = payload?.expected_output ?? "";
    const failureMode = payload?.failure_mode ?? "none";
    const toolSequence = payload?.tool_call_sequence ?? [];
    const reasoningChain = payload?.reasoning_chain ?? [];
    const executionSteps = payload?.execution_steps ?? [];
    const executionText = executionSteps
      .map((step, index) =>
        [
          `${index + 1}. ${step.tool_name ?? step.name ?? "step"} (${step.component ?? "unknown"})`,
          step.input ? `Input: ${step.input.slice(0, 1500)}` : "",
          step.tool_arguments !== undefined
            ? `Arguments: ${JSON.stringify(step.tool_arguments).slice(0, 1500)}`
            : "",
          step.output ? `Output: ${step.output.slice(0, 3000)}` : "",
          step.error ? `Error: ${step.error.slice(0, 1000)}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      )
      .join("\n\n");

    const user = [
      `Task type: trace_evaluation`,
      `Metrics: agentic_planning_quality`,
      "",
      `User message:`,
      userMessage,
      "",
      `Assistant output:`,
      assistantMessage,
      expectedOutput ? `Expected output:\n${expectedOutput}` : "",
      "",
      `Failure mode:`,
      failureMode,
      "",
      `Tool call sequence:`,
      toolSequence.join(" → "),
      "",
      `Reasoning chain:`,
      reasoningChain.join("\n"),
      "",
      `Execution steps:`,
      executionText || "none",
    ].filter(Boolean).join("\n");

    return {
      system: LLM_JUDGE_SYSTEM_PROMPT,
      user: user + PLANNING_QUALITY_CRITERIA
    };
  },
};

export const SESSION_METRICS_RUBRIC: Rubric = {
  id: "session_metrics_v1",
  version: "1.0.0",
  taskType: "session_evaluation",
  metrics: [
    { name: "session_satisfaction_proxy" },
    { name: "context_retention" },
    { name: "user_correction_recovery" },
    { name: "consistency" },
  ],
  buildPrompt: (interaction) => {
    const payload = interaction.payload as {
      conversation_history?: Array<{ role: string; content: string }>;
      user_message?: string;
      assistant_message?: string;
      prior_corrections?: string[];
      traces?: Array<{
        traceId?: string;
        finalOutput?: string;
        failureMode?: string;
        spans?: Array<{
          name?: string;
          toolName?: string;
          output?: string;
          error?: string;
        }>;
      }>;
    } | undefined;

    const history = payload?.conversation_history ?? [];
    const userMessage = payload?.user_message ?? "<empty>";
    const assistantMessage = payload?.assistant_message ?? "<empty>";
    const priorCorrections = payload?.prior_corrections ?? [];
    const traces = payload?.traces ?? [];

    const historyText = history.slice(-20).map((h: { role: string; content: string }) =>
      `${h.role}: ${h.content.slice(0, 150)}`
    ).join("\n");
    const traceEvidence = traces
      .slice(-10)
      .map((trace, traceIndex) => {
        const steps = (trace.spans ?? [])
          .slice(-12)
          .map((span, spanIndex) =>
            [
              `  ${spanIndex + 1}. ${span.toolName ?? span.name ?? "step"}`,
              span.output ? `Output: ${span.output.slice(0, 1000)}` : "",
              span.error ? `Error: ${span.error.slice(0, 500)}` : "",
            ]
              .filter(Boolean)
              .join("\n     "),
          )
          .join("\n");
        return [
          `Trace ${traceIndex + 1}${trace.traceId ? ` (${trace.traceId})` : ""}`,
          `Failure mode: ${trace.failureMode ?? "none"}`,
          trace.finalOutput ? `Final output: ${trace.finalOutput.slice(0, 1500)}` : "",
          steps ? `Execution:\n${steps}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      })
      .join("\n\n");

    const user = [
      `Task type: session_evaluation`,
      `Metrics: session_satisfaction_proxy, context_retention, user_correction_recovery, consistency`,
      "",
      `Recent conversation (up to 20 messages):`,
      historyText,
      "",
      `Prior corrections addressed: ${priorCorrections.join(", ") || "none"}`,
      "",
      `Current user message:`,
      userMessage,
      "",
      `Current assistant output:`,
      assistantMessage,
      "",
      `Trace evidence:`,
      traceEvidence || "none",
    ].filter(Boolean).join("\n");

    return {
      system: LLM_JUDGE_SYSTEM_PROMPT,
      user: user + SESSION_SATISFACTION_CRITERIA + CONTEXT_RETENTION_CRITERIA + CORRECTION_RECOVERY_CRITERIA + CONSISTENCY_CRITERIA
    };
  },
};

export function getRubric(taskType: string): Rubric | null {
  const ALL_RUBRICS = {
    ...rubricsByTaskType,
    span_evaluation: SPAN_METRICS_RUBRIC,
    trace_evaluation: TRACE_METRICS_RUBRIC,
    session_evaluation: SESSION_METRICS_RUBRIC,
  };
  return ALL_RUBRICS[taskType] ?? null;
}

export function listRubrics(): Rubric[] {
  return [...Object.values(rubricsByTaskType), SPAN_METRICS_RUBRIC, TRACE_METRICS_RUBRIC, SESSION_METRICS_RUBRIC];
}
