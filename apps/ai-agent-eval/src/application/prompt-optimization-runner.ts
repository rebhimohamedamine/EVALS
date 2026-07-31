import type { DatasetExample } from "../domain/evaluation";
import type { CreatePromptOptimizationReportInput } from "../domain/prompt-optimization";
import {
  completePromptOptimizationText,
  completeViaEvalAgent,
  type PromptOptimizationLlmTarget,
} from "./prompt-optimization-llm";

export type PromptOptimizationAlgorithm = "GEPA" | "MIPROv2";

export type RunPromptOptimizationInput = {
  projectId: string;
  label?: string;
  algorithm: PromptOptimizationAlgorithm;
  promptTemplate: string;
  examples: DatasetExample[];
  iterations?: number;
  maxExamples?: number;
  llm?: PromptOptimizationLlmTarget | null;
  useEvalAgent?: boolean;
};

type CandidateScore = CreatePromptOptimizationReportInput["scores"][string][number];

function renderTemplate(template: string, input: string): string {
  return template
    .replaceAll("{{input}}", input)
    .replaceAll("{{INPUT}}", input)
    .replaceAll("{{{input}}}", input);
}

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function exactMatch(expected: string, actual: string): number {
  return normalize(expected) === normalize(actual) ? 1 : 0;
}

function stringSimilarity(expected: string, actual: string): number {
  const left = normalize(expected);
  const right = normalize(actual);
  if (!left && !right) return 1;
  if (!left || !right) return 0;
  if (left === right) return 1;
  const max = Math.max(left.length, right.length);
  let matches = 0;
  const limit = Math.min(left.length, right.length);
  for (let index = 0; index < limit; index += 1) {
    if (left[index] === right[index]) matches += 1;
  }
  return matches / max;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

async function generateOutput(
  input: RunPromptOptimizationInput,
  promptTemplate: string,
  exampleInput: string,
): Promise<string> {
  const rendered = renderTemplate(promptTemplate, exampleInput);
  if (input.llm) {
    return completePromptOptimizationText(input.llm, rendered);
  }
  if (input.useEvalAgent) {
    return completeViaEvalAgent(rendered);
  }
  throw new Error(
    "Configure an LLM judge integration for this project (or set EVAL_AGENT_URL) to run Prompt Studio.",
  );
}

async function rewritePrompt(
  input: RunPromptOptimizationInput,
  currentTemplate: string,
  weakExamples: Array<{ input: string; expected: string; actual: string }>,
): Promise<string> {
  const guidance = [
    "Improve the following prompt for better accuracy on the dataset.",
    "Keep {{input}} as the placeholder for the user text.",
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

  if (input.llm) {
    const rewritten = await completePromptOptimizationText(input.llm, guidance);
    if (rewritten.includes("{{input}}") || rewritten.includes("{{{input}}}")) {
      return rewritten.trim();
    }
  }

  // Heuristic fallback mutation when the rewriter omits {{input}}.
  const extras = [
    "Be precise and follow the output format strictly.",
    "Prefer the expected label style from the dataset.",
    "Do not add explanations unless required.",
  ];
  const pick = extras[Math.floor(Math.random() * extras.length)] ?? extras[0]!;
  if (currentTemplate.includes("{{input}}")) {
    return `${currentTemplate.trim()}\n\n${pick}`;
  }
  return `${currentTemplate.trim()}\n\n${pick}\n\nText: {{input}}`;
}

async function scoreCandidate(
  input: RunPromptOptimizationInput,
  candidateId: string,
  promptTemplate: string,
  examples: DatasetExample[],
): Promise<{ scores: CandidateScore[]; aggregate: number; template: string }> {
  const scores: CandidateScore[] = [];

  for (let index = 0; index < examples.length; index += 1) {
    const example = examples[index]!;
    const expected = example.goldenOutput ?? "";
    const actual = await generateOutput(input, promptTemplate, example.input);
    const exact = exactMatch(expected, actual);
    const similarity = stringSimilarity(expected, actual);
    const aggregate = mean([exact, similarity]);
    scores.push({
      goldenId: example.id,
      goldenIndex: index,
      input: example.input,
      expectedOutput: expected,
      actualOutput: actual,
      scoresByMetric: {
        exact_match: exact,
        string_similarity: similarity,
      },
      aggregate,
      metrics: [
        { name: "exact_match", score: exact, passed: exact >= 1 },
        { name: "string_similarity", score: similarity, passed: similarity >= 0.8 },
      ],
    });
  }

  return {
    scores,
    aggregate: mean(scores.map((score) => score.aggregate)),
    template: promptTemplate,
  };
}

function toPromptJson(template: string) {
  return { textTemplate: template };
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

  const iterations = Math.max(1, Math.min(input.iterations ?? 4, 12));
  const optimizationId = `opt-${Date.now()}`;
  const parents: Record<string, string | null> = { "candidate-0": null };
  const prompts: Record<string, Record<string, unknown>> = {
    "candidate-0": toPromptJson(input.promptTemplate),
  };
  const scores: Record<string, CandidateScore[]> = {};
  const acceptedIterations: CreatePromptOptimizationReportInput["acceptedIterations"] = [];

  let bestId = "candidate-0";
  let bestTemplate = input.promptTemplate;
  let bestAggregate = 0;

  const baseline = await scoreCandidate(input, "candidate-0", input.promptTemplate, examples);
  scores["candidate-0"] = baseline.scores;
  bestAggregate = baseline.aggregate;

  if (input.algorithm === "GEPA") {
    for (let iteration = 1; iteration <= iterations; iteration += 1) {
      const candidateId = `candidate-${iteration}`;
      const weak = (scores[bestId] ?? [])
        .filter((score) => score.aggregate < 0.999)
        .map((score) => ({
          input: score.input,
          expected: score.expectedOutput ?? "",
          actual: score.actualOutput,
        }));

      const nextTemplate = await rewritePrompt(input, bestTemplate, weak);
      parents[candidateId] = bestId;
      prompts[candidateId] = toPromptJson(nextTemplate);

      const evaluated = await scoreCandidate(input, candidateId, nextTemplate, examples);
      scores[candidateId] = evaluated.scores;
      const delta = evaluated.aggregate - bestAggregate;
      if (delta > 0.0001) {
        acceptedIterations.push({
          iteration,
          beforeId: bestId,
          afterId: candidateId,
          beforeScore: bestAggregate,
          afterScore: evaluated.aggregate,
          delta,
        });
        bestId = candidateId;
        bestTemplate = nextTemplate;
        bestAggregate = evaluated.aggregate;
      }
    }
  } else {
    // MIPROv2-style: propose instruction variants, then trial combinations.
    const instructions: string[] = [];
    for (let index = 0; index < Math.min(iterations, 5); index += 1) {
      const proposed = await rewritePrompt(input, bestTemplate, [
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
      const nextTemplate = instructions[(trial - 1) % instructions.length] ?? bestTemplate;
      parents[candidateId] = bestId;
      prompts[candidateId] = toPromptJson(nextTemplate);
      const evaluated = await scoreCandidate(input, candidateId, nextTemplate, examples);
      scores[candidateId] = evaluated.scores;
      const delta = evaluated.aggregate - bestAggregate;
      if (delta > 0.0001) {
        acceptedIterations.push({
          iteration: trial,
          beforeId: bestId,
          afterId: candidateId,
          beforeScore: bestAggregate,
          afterScore: evaluated.aggregate,
          delta,
        });
        bestId = candidateId;
        bestTemplate = nextTemplate;
        bestAggregate = evaluated.aggregate;
      }
    }
  }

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
