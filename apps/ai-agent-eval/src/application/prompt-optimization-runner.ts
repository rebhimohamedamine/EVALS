import type { DatasetExample } from "../domain/evaluation";
import type { CreatePromptOptimizationReportInput } from "../domain/prompt-optimization";
import {
  completePromptOptimizationChat,
  completePromptOptimizationText,
  completeViaEvalAgent,
  type PromptOptimizationLlmTarget,
} from "./prompt-optimization-llm";

export type PromptOptimizationAlgorithm = "GEPA" | "MIPROv2";

export type PromptOptimizationMetric =
  | "equals"
  | "json_schema"
  | "geval"
  | "levenshtein";

export type PromptChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type PromptOptimizationMetricParams = {
  caseSensitive?: boolean;
  jsonSchema?: string;
  taskIntroduction?: string;
  evaluationCriteria?: string;
  referenceKey?: string;
};

export type PromptOptimizationProgressEvent =
  | { type: "log"; level: "info" | "warn" | "error"; message: string }
  | {
      type: "trial";
      candidateId: string;
      score: number;
      accepted: boolean;
      bestId: string;
      bestScore: number;
      prompt: Record<string, unknown>;
      iteration: number;
      totalIterations: number;
      percent: number;
      metric: string;
    };

export type RunPromptOptimizationInput = {
  projectId: string;
  label?: string;
  algorithm: PromptOptimizationAlgorithm;
  promptTemplate?: string;
  messages?: PromptChatMessage[];
  examples: DatasetExample[];
  iterations?: number;
  maxExamples?: number;
  metric?: PromptOptimizationMetric;
  metricParams?: PromptOptimizationMetricParams;
  llm?: PromptOptimizationLlmTarget | null;
  useEvalAgent?: boolean;
  onProgress?: (event: PromptOptimizationProgressEvent) => void | Promise<void>;
};

type CandidateScore = CreatePromptOptimizationReportInput["scores"][string][number];

type ExampleVars = Record<string, string>;

function exampleVars(example: DatasetExample): ExampleVars {
  const vars: ExampleVars = {
    input: example.input,
    question: example.input,
    answer: example.goldenOutput ?? "",
    expected: example.goldenOutput ?? "",
    expected_output: example.goldenOutput ?? "",
    goldenOutput: example.goldenOutput ?? "",
    context: example.context ?? "",
  };
  for (const [key, value] of Object.entries(example.metadata ?? {})) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      vars[key] = String(value);
    }
  }
  return vars;
}

function renderTemplate(template: string, vars: ExampleVars): string {
  return template.replace(/\{\{\{?\s*([a-zA-Z0-9_]+)\s*\}?\}\}/g, (_match, key: string) => {
    return vars[key] ?? "";
  });
}

function normalize(text: string, caseSensitive: boolean): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  return caseSensitive ? trimmed : trimmed.toLowerCase();
}

function exactMatch(expected: string, actual: string, caseSensitive: boolean): number {
  return normalize(expected, caseSensitive) === normalize(actual, caseSensitive) ? 1 : 0;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      dp[i]![j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1]![j - 1]!
          : 1 + Math.min(dp[i - 1]![j]!, dp[i]![j - 1]!, dp[i - 1]![j - 1]!);
    }
  }
  return dp[m]![n]!;
}

function levenshteinRatio(expected: string, actual: string, caseSensitive: boolean): number {
  const left = normalize(expected, caseSensitive);
  const right = normalize(actual, caseSensitive);
  if (!left && !right) return 1;
  const max = Math.max(left.length, right.length);
  if (max === 0) return 1;
  return 1 - levenshteinDistance(left, right) / max;
}

function parseJsonSafe(text: string): unknown | null {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function validateAgainstJsonSchema(value: unknown, schemaRaw: string): number {
  const schema = parseJsonSafe(schemaRaw);
  if (!schema || typeof schema !== "object") return 0;
  const schemaObj = schema as Record<string, unknown>;

  if (schemaObj.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return 0;
    const required = Array.isArray(schemaObj.required)
      ? schemaObj.required.filter((item): item is string => typeof item === "string")
      : [];
    const record = value as Record<string, unknown>;
    if (required.some((key) => !(key in record))) return 0;

    const properties =
      schemaObj.properties && typeof schemaObj.properties === "object"
        ? (schemaObj.properties as Record<string, { type?: string }>)
        : {};
    for (const [key, prop] of Object.entries(properties)) {
      if (!(key in record) || !prop?.type) continue;
      const actualType = Array.isArray(record[key]) ? "array" : typeof record[key];
      if (prop.type === "integer") {
        if (typeof record[key] !== "number" || !Number.isInteger(record[key])) return 0;
      } else if (prop.type !== actualType && !(prop.type === "number" && actualType === "number")) {
        return 0;
      }
    }
    return 1;
  }

  if (schemaObj.type === "array") {
    return Array.isArray(value) ? 1 : 0;
  }

  if (typeof schemaObj.type === "string") {
    const actualType = Array.isArray(value) ? "array" : typeof value;
    return schemaObj.type === actualType ? 1 : 0;
  }

  return value !== null && value !== undefined ? 1 : 0;
}

function resolveReference(example: DatasetExample, referenceKey?: string): string {
  if (!referenceKey || referenceKey === "goldenOutput" || referenceKey === "answer") {
    return example.goldenOutput ?? "";
  }
  if (referenceKey === "input" || referenceKey === "question") return example.input;
  if (referenceKey === "context") return example.context ?? "";
  const fromMeta = example.metadata?.[referenceKey];
  if (typeof fromMeta === "string") return fromMeta;
  if (fromMeta !== undefined) return JSON.stringify(fromMeta);
  return example.goldenOutput ?? "";
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function resolveMessages(input: RunPromptOptimizationInput): PromptChatMessage[] {
  if (input.messages && input.messages.length > 0) {
    return input.messages.filter((message) => message.content.trim().length > 0);
  }
  const template = input.promptTemplate?.trim();
  if (!template) {
    throw new Error("Provide a prompt template or chat messages.");
  }
  return [{ role: "user", content: template }];
}

function messagesToTemplate(messages: PromptChatMessage[]): string {
  if (messages.length === 1 && messages[0]!.role === "user") {
    return messages[0]!.content;
  }
  return messages.map((message) => `${message.role}: ${message.content}`).join("\n\n");
}

function toPromptJson(messages: PromptChatMessage[]) {
  if (messages.length === 1 && messages[0]!.role === "user") {
    return { textTemplate: messages[0]!.content };
  }
  return {
    messagesTemplate: messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  };
}

async function generateOutput(
  input: RunPromptOptimizationInput,
  messages: PromptChatMessage[],
  vars: ExampleVars,
): Promise<string> {
  const rendered = messages.map((message) => ({
    role: message.role,
    content: renderTemplate(message.content, vars),
  }));

  if (input.llm) {
    return completePromptOptimizationChat(input.llm, rendered);
  }
  if (input.useEvalAgent) {
    return completeViaEvalAgent(messagesToTemplate(rendered));
  }
  throw new Error(
    "Configure an LLM judge integration for this project (or set EVAL_AGENT_URL) to run Prompt Studio.",
  );
}

async function scoreWithGEval(
  input: RunPromptOptimizationInput,
  vars: ExampleVars,
  actual: string,
): Promise<number> {
  const intro =
    input.metricParams?.taskIntroduction?.trim() ||
    "You are evaluating how well an AI assistant answers the task.";
  const criteria =
    input.metricParams?.evaluationCriteria?.trim() ||
    "Score the output from 0 to 10 based on correctness versus the expected answer.";
  const prompt = [
    renderTemplate(intro, vars),
    "",
    renderTemplate(criteria, vars),
    "",
    `Input: ${vars.input}`,
    `Expected: ${vars.answer}`,
    `Actual output: ${actual}`,
    "",
    "Reply with ONLY a number from 0 to 10.",
  ].join("\n");

  let raw = "";
  if (input.llm) {
    raw = await completePromptOptimizationText(input.llm, prompt);
  } else if (input.useEvalAgent) {
    raw = await completeViaEvalAgent(prompt);
  } else {
    return 0;
  }

  const match = raw.match(/(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const score = Number(match[1]);
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(1, score / 10));
}

async function scoreExample(
  input: RunPromptOptimizationInput,
  metric: PromptOptimizationMetric,
  example: DatasetExample,
  actual: string,
): Promise<{ name: string; score: number; passed: boolean }> {
  const caseSensitive = Boolean(input.metricParams?.caseSensitive);
  const expected = resolveReference(example, input.metricParams?.referenceKey);

  if (metric === "equals") {
    const score = exactMatch(expected, actual, caseSensitive);
    return { name: "equals", score, passed: score >= 1 };
  }

  if (metric === "levenshtein") {
    const score = levenshteinRatio(expected, actual, caseSensitive);
    return { name: "levenshtein", score, passed: score >= 0.8 };
  }

  if (metric === "json_schema") {
    const schema =
      input.metricParams?.jsonSchema?.trim() ||
      resolveReference(example, input.metricParams?.referenceKey || "json_schema");
    const parsed = parseJsonSafe(actual);
    const score = parsed === null ? 0 : validateAgainstJsonSchema(parsed, schema);
    return { name: "json_schema", score, passed: score >= 1 };
  }

  const score = await scoreWithGEval(input, exampleVars(example), actual);
  return { name: "geval", score, passed: score >= 0.7 };
}

async function rewritePrompt(
  input: RunPromptOptimizationInput,
  currentMessages: PromptChatMessage[],
  weakExamples: Array<{ input: string; expected: string; actual: string }>,
): Promise<PromptChatMessage[]> {
  const currentTemplate = messagesToTemplate(currentMessages);
  const guidance = [
    "Improve the following prompt for better accuracy on the dataset.",
    "Keep placeholders like {{input}} / {{question}} unchanged.",
    "If the prompt uses chat roles (system:/user:), preserve that structure.",
    "Return ONLY the improved prompt template text.",
    "",
    "Current prompt:",
    currentTemplate,
    "",
    "Weak examples:",
    ...weakExamples.slice(0, 3).map(
      (example, index) =>
        `${index + 1}. input=${example.input} expected=${example.expected} actual=${example.actual}`,
    ),
  ].join("\n");

  let rewritten = "";
  if (input.llm) {
    rewritten = (await completePromptOptimizationText(input.llm, guidance)).trim();
  }

  if (rewritten) {
    const hasPlaceholder = /\{\{\{?\s*[a-zA-Z0-9_]+\s*\}?\}\}/.test(rewritten);
    if (hasPlaceholder) {
      if (/^system:|^user:|^assistant:/m.test(rewritten)) {
        return parseRoleText(rewritten);
      }
      if (currentMessages.length === 1) {
        return [{ role: "user", content: rewritten }];
      }
      return currentMessages.map((message, index) =>
        index === 0 ? { ...message, content: rewritten } : message,
      );
    }
  }

  const extras = [
    "Be precise and follow the output format strictly.",
    "Prefer the expected label style from the dataset.",
    "Do not add explanations unless required.",
  ];
  const pick = extras[Math.floor(Math.random() * extras.length)] ?? extras[0]!;
  return currentMessages.map((message, index) => {
    if (index !== 0) return message;
    const content = message.content.includes("{{")
      ? `${message.content.trim()}\n\n${pick}`
      : `${message.content.trim()}\n\n${pick}\n\nText: {{input}}`;
    return { ...message, content };
  });
}

function parseRoleText(text: string): PromptChatMessage[] {
  const lines = text.split(/\n/);
  const messages: PromptChatMessage[] = [];
  let current: PromptChatMessage | null = null;
  for (const line of lines) {
    const match = line.match(/^(system|user|assistant)\s*:\s*(.*)$/i);
    if (match) {
      if (current) messages.push(current);
      current = {
        role: match[1]!.toLowerCase() as PromptChatMessage["role"],
        content: match[2] ?? "",
      };
    } else if (current) {
      current.content = `${current.content}\n${line}`.trim();
    }
  }
  if (current) messages.push(current);
  return messages.length > 0 ? messages : [{ role: "user", content: text }];
}

async function scoreCandidate(
  input: RunPromptOptimizationInput,
  messages: PromptChatMessage[],
  examples: DatasetExample[],
  metric: PromptOptimizationMetric,
): Promise<{ scores: CandidateScore[]; aggregate: number; messages: PromptChatMessage[] }> {
  const scores: CandidateScore[] = [];

  for (let index = 0; index < examples.length; index += 1) {
    const example = examples[index]!;
    const vars = exampleVars(example);
    const expected = resolveReference(example, input.metricParams?.referenceKey);
    const actual = await generateOutput(input, messages, vars);
    const metricScore = await scoreExample(input, metric, example, actual);
    scores.push({
      goldenId: example.id,
      goldenIndex: index,
      input: example.input,
      expectedOutput: expected,
      actualOutput: actual,
      scoresByMetric: { [metricScore.name]: metricScore.score },
      aggregate: metricScore.score,
      metrics: [
        {
          name: metricScore.name,
          score: metricScore.score,
          passed: metricScore.passed,
        },
      ],
    });
  }

  return {
    scores,
    aggregate: mean(scores.map((score) => score.aggregate)),
    messages,
  };
}

async function emitProgress(
  input: RunPromptOptimizationInput,
  event: PromptOptimizationProgressEvent,
) {
  await input.onProgress?.(event);
}

export async function runPromptOptimization(
  input: RunPromptOptimizationInput,
): Promise<CreatePromptOptimizationReportInput> {
  const maxExamples = Math.max(1, Math.min(input.maxExamples ?? 12, 50));
  const examples = input.examples
    .filter((example) => example.input.trim().length > 0)
    .slice(0, maxExamples);

  if (examples.length === 0) {
    throw new Error("Dataset has no usable examples with input text.");
  }

  const metric = input.metric ?? "equals";
  const iterations = Math.max(1, Math.min(input.iterations ?? 4, 12));
  const optimizationId = `opt-${Date.now()}`;
  const baseMessages = resolveMessages(input);
  const parents: Record<string, string | null> = { "candidate-0": null };
  const prompts: Record<string, Record<string, unknown>> = {
    "candidate-0": toPromptJson(baseMessages),
  };
  const scores: Record<string, CandidateScore[]> = {};
  const acceptedIterations: CreatePromptOptimizationReportInput["acceptedIterations"] = [];
  const totalSteps = iterations + 1;

  let bestId = "candidate-0";
  let bestMessages = baseMessages;
  let bestAggregate = 0;

  await emitProgress(input, {
    type: "log",
    level: "info",
    message: `Starting ${input.algorithm} · metric=${metric} · ${examples.length} examples · ${iterations} iterations`,
  });
  await emitProgress(input, {
    type: "log",
    level: "info",
    message: "Scoring baseline prompt (candidate-0)…",
  });

  const baseline = await scoreCandidate(input, baseMessages, examples, metric);
  scores["candidate-0"] = baseline.scores;
  bestAggregate = baseline.aggregate;
  await emitProgress(input, {
    type: "trial",
    candidateId: "candidate-0",
    score: baseline.aggregate,
    accepted: true,
    bestId,
    bestScore: bestAggregate,
    prompt: prompts["candidate-0"]!,
    iteration: 0,
    totalIterations: iterations,
    percent: Math.round((1 / totalSteps) * 100),
    metric,
  });
  await emitProgress(input, {
    type: "log",
    level: "info",
    message: `Baseline score: ${baseline.aggregate.toFixed(4)}`,
  });

  if (input.algorithm === "GEPA") {
    for (let iteration = 1; iteration <= iterations; iteration += 1) {
      const candidateId = `candidate-${iteration}`;
      await emitProgress(input, {
        type: "log",
        level: "info",
        message: `Testing new prompt variant… (${candidateId})`,
      });
      const weak = (scores[bestId] ?? [])
        .filter((score) => score.aggregate < 0.999)
        .map((score) => ({
          input: score.input,
          expected: score.expectedOutput ?? "",
          actual: score.actualOutput,
        }));

      const nextMessages = await rewritePrompt(input, bestMessages, weak);
      parents[candidateId] = bestId;
      prompts[candidateId] = toPromptJson(nextMessages);

      const evaluated = await scoreCandidate(input, nextMessages, examples, metric);
      scores[candidateId] = evaluated.scores;
      const delta = evaluated.aggregate - bestAggregate;
      const accepted = delta > 0.0001;
      if (accepted) {
        acceptedIterations.push({
          iteration,
          beforeId: bestId,
          afterId: candidateId,
          beforeScore: bestAggregate,
          afterScore: evaluated.aggregate,
          delta,
        });
        bestId = candidateId;
        bestMessages = nextMessages;
        bestAggregate = evaluated.aggregate;
        await emitProgress(input, {
          type: "log",
          level: "info",
          message: `Trial ${iteration}: accepted ${candidateId}, score: ${evaluated.aggregate}`,
        });
      } else {
        await emitProgress(input, {
          type: "log",
          level: "info",
          message: `Trial ${iteration}: ${candidateId} score ${evaluated.aggregate.toFixed(4)} did not beat best ${bestAggregate.toFixed(4)}`,
        });
      }
      await emitProgress(input, {
        type: "trial",
        candidateId,
        score: evaluated.aggregate,
        accepted,
        bestId,
        bestScore: bestAggregate,
        prompt: prompts[candidateId]!,
        iteration,
        totalIterations: iterations,
        percent: Math.round(((iteration + 1) / totalSteps) * 100),
        metric,
      });
    }
  } else {
    await emitProgress(input, {
      type: "log",
      level: "info",
      message: "MIPROv2: proposing instruction variants…",
    });
    const instructions: PromptChatMessage[][] = [];
    for (let index = 0; index < Math.min(iterations, 5); index += 1) {
      const proposed = await rewritePrompt(input, bestMessages, [
        {
          input: examples[index % examples.length]!.input,
          expected: examples[index % examples.length]!.goldenOutput ?? "",
          actual: "",
        },
      ]);
      instructions.push(proposed);
    }

    for (let trial = 1; trial <= iterations; trial += 1) {
      const candidateId = `candidate-${trial}`;
      await emitProgress(input, {
        type: "log",
        level: "info",
        message: `Testing instruction combination… (${candidateId})`,
      });
      const nextMessages = instructions[(trial - 1) % instructions.length] ?? bestMessages;
      parents[candidateId] = bestId;
      prompts[candidateId] = toPromptJson(nextMessages);
      const evaluated = await scoreCandidate(input, nextMessages, examples, metric);
      scores[candidateId] = evaluated.scores;
      const delta = evaluated.aggregate - bestAggregate;
      const accepted = delta > 0.0001;
      if (accepted) {
        acceptedIterations.push({
          iteration: trial,
          beforeId: bestId,
          afterId: candidateId,
          beforeScore: bestAggregate,
          afterScore: evaluated.aggregate,
          delta,
        });
        bestId = candidateId;
        bestMessages = nextMessages;
        bestAggregate = evaluated.aggregate;
        await emitProgress(input, {
          type: "log",
          level: "info",
          message: `Trial ${trial}: accepted ${candidateId}, score: ${evaluated.aggregate}`,
        });
      } else {
        await emitProgress(input, {
          type: "log",
          level: "info",
          message: `Trial ${trial}: ${candidateId} score ${evaluated.aggregate.toFixed(4)} did not beat best ${bestAggregate.toFixed(4)}`,
        });
      }
      await emitProgress(input, {
        type: "trial",
        candidateId,
        score: evaluated.aggregate,
        accepted,
        bestId,
        bestScore: bestAggregate,
        prompt: prompts[candidateId]!,
        iteration: trial,
        totalIterations: iterations,
        percent: Math.round(((trial + 1) / totalSteps) * 100),
        metric,
      });
    }
  }

  await emitProgress(input, {
    type: "log",
    level: "info",
    message: `Optimization complete. Best=${bestId} score=${bestAggregate.toFixed(4)}`,
  });

  return {
    projectId: input.projectId,
    label: input.label?.trim() || `${input.algorithm} · Prompt Studio`,
    optimizationId,
    algorithm: input.algorithm,
    bestId,
    acceptedIterations,
    parents,
    scores,
    prompts,
  };
}
