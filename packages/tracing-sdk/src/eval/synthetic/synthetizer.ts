import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDataset } from "../eval-dataset";
import { EvalClient } from "../eval-client";
import type { FreeformMetadata, SingleTurnDatasetRow } from "../types";
import { requestJsonFromLlm, resolveSyntheticLlmConfig } from "./llm-client";
import type { SyntheticLlmConfig } from "./types";

export type SyntheticMethod =
  | "from_trajectory"
  | "from_tools"
  | "from_goldens"
  | "from_scratch";

export type SyntheticTurnType = "single-turn" | "multi-turn";

export type SyntheticTestCase = {
  id: string;
  input: unknown;
  expectedOutput: unknown;
  metadata: {
    sourceType: "synthetic";
    method: SyntheticMethod;
    sourceIds?: string[];
    capability?: string;
    transformation?: string;
    difficulty?: string;
  } & FreeformMetadata;
};

export type SyntheticPrompt = {
  system: string;
  user: string;
};

type GenerationMode = "llm" | "fallback";

type BaseSyntheticInput = {
  method: SyntheticMethod;
  turnType?: SyntheticTurnType;
  agentRole: string;
  count: number;
  inputShape?: unknown;
  outputShape?: unknown;
  datasetName?: string;
  description?: string;
  pushToBackend?: boolean;
  baseUrl?: string;
  projectId?: string;
  llm?: Partial<SyntheticLlmConfig>;
};

export type FromTrajectoryInput = BaseSyntheticInput & {
  method: "from_trajectory";
  tracesFile: string;
};

export type FromToolsInput = BaseSyntheticInput & {
  method: "from_tools";
  capabilities: Array<string | Record<string, unknown>>;
};

export type FromGoldensInput = BaseSyntheticInput & {
  method: "from_goldens";
  goldensFile: string;
};

export type FromScratchInput = BaseSyntheticInput & {
  method: "from_scratch";
  constraints?: string[];
};

export type SynthetizerInput =
  | FromTrajectoryInput
  | FromToolsInput
  | FromGoldensInput
  | FromScratchInput;

export type SynthetizerOutput = {
  cases: SyntheticTestCase[];
  datasetName?: string;
  backendDatasetId?: string;
};

type LlmSyntheticPayload = {
  test_cases?: unknown;
};

function sourceSummary(input: SynthetizerInput): FreeformMetadata {
  switch (input.method) {
    case "from_trajectory":
      return { tracesFile: input.tracesFile };
    case "from_goldens":
      return { goldensFile: input.goldensFile };
    case "from_tools":
      return { capabilityCount: input.capabilities.length };
    case "from_scratch":
      return { constraintsCount: input.constraints?.length ?? 0 };
  }
}

function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(resolve(path), "utf8")) as unknown;
}

function sampleJson(value: unknown, limit = 40): unknown {
  if (Array.isArray(value)) return value.slice(0, limit);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of [
      "traces",
      "logs",
      "content",
      "examples",
      "goldens",
      "cases",
    ]) {
      if (Array.isArray(record[key])) return record[key].slice(0, limit);
    }
  }
  return value;
}

function outputContract(): string {
  return [
    "Return strict JSON only with this shape:",
    "{",
    '  "test_cases": [',
    "    {",
    '      "id": "stable-string-id",',
    '      "input": {},',
    '      "expectedOutput": {},',
    '      "metadata": {',
    '        "difficulty": "easy|medium|hard|ambiguous|adversarial",',
    '        "sourceIds": [],',
    '        "capability": "optional capability name",',
    '        "transformation": "optional transformation description"',
    "      }",
    "    }",
    "  ]",
    "}",
  ].join("\n");
}

function shapeBlock(input: BaseSyntheticInput): string {
  return [
    `Agent role:\n${input.agentRole}`,
    `Requested count: ${input.count}`,
    `Turn type: ${input.turnType ?? "single-turn"}`,
    `Input shape:\n${JSON.stringify(input.inputShape ?? "free-form agent input", null, 2)}`,
    `Expected output shape:\n${JSON.stringify(input.outputShape ?? "free-form expected output", null, 2)}`,
  ].join("\n\n");
}

export function buildFromTrajectoryPrompt(
  input: FromTrajectoryInput,
): SyntheticPrompt {
  const traces = sampleJson(readJsonFile(input.tracesFile));
  return {
    system:
      "You generate synthetic evaluation datasets from real AI agent trajectories. Learn patterns, do not copy examples verbatim, and return strict JSON.",
    user: [
      shapeBlock(input),
      `Real trajectory/log samples:\n${JSON.stringify(traces, null, 2)}`,
      "Task:",
      "- Infer common user intents, tool usage, errors, successful paths, and complexity levels.",
      "- Generate similar-but-different test cases.",
      "- Combine and mutate patterns from the logs.",
      "- Preserve realistic phrasing and edge cases from real usage.",
      "- Include sourceIds when a case is inspired by specific logs.",
      outputContract(),
    ].join("\n\n"),
  };
}

export function buildFromToolsPrompt(input: FromToolsInput): SyntheticPrompt {
  return {
    system:
      "You generate synthetic evaluation datasets that force an AI agent to use specified capabilities. Return strict JSON.",
    user: [
      shapeBlock(input),
      `Capabilities/tools/patterns to cover:\n${JSON.stringify(input.capabilities, null, 2)}`,
      "Task:",
      "- Generate test cases that specifically require each capability.",
      "- Balance coverage across all capabilities.",
      "- Make the required capability obvious in metadata.capability.",
      "- Include simple and difficult variants for each capability.",
      "- Do not rely on any capability not listed unless necessary for a realistic case.",
      outputContract(),
    ].join("\n\n"),
  };
}

export function buildFromGoldensPrompt(
  input: FromGoldensInput,
): SyntheticPrompt {
  const goldens = sampleJson(readJsonFile(input.goldensFile));
  return {
    system:
      "You expand manually created golden evaluation cases into a larger synthetic dataset. Return strict JSON.",
    user: [
      shapeBlock(input),
      `Manual golden test cases:\n${JSON.stringify(goldens, null, 2)}`,
      "Task:",
      "- Mutate values, time ranges, entities, and wording.",
      "- Rephrase without changing meaning.",
      "- Combine related goldens into harder cases.",
      "- Add constraints or follow-up style variants.",
      "- Add ambiguity/adversarial variants when appropriate.",
      "- Preserve correctness and include metadata.transformation.",
      "- Include sourceIds pointing to original golden ids when available.",
      outputContract(),
    ].join("\n\n"),
  };
}

export function buildFromScratchPrompt(
  input: FromScratchInput,
): SyntheticPrompt {
  return {
    system:
      "You invent synthetic evaluation datasets from an agent role and input/output contract. Return strict JSON.",
    user: [
      shapeBlock(input),
      `Constraints:\n${JSON.stringify(input.constraints ?? [], null, 2)}`,
      "Task:",
      "- Invent diverse new test cases from scratch.",
      "- Cover easy, medium, hard, ambiguous, and adversarial examples.",
      "- Respect the input and expected output shape exactly.",
      "- Make cases realistic for the described agent.",
      "- Avoid relying on hidden external data.",
      outputContract(),
    ].join("\n\n"),
  };
}

function buildPrompt(input: SynthetizerInput): SyntheticPrompt {
  switch (input.method) {
    case "from_trajectory":
      return buildFromTrajectoryPrompt(input);
    case "from_tools":
      return buildFromToolsPrompt(input);
    case "from_goldens":
      return buildFromGoldensPrompt(input);
    case "from_scratch":
      return buildFromScratchPrompt(input);
  }
}

function fallbackCases(input: SynthetizerInput): SyntheticTestCase[] {
  return Array.from({ length: Math.min(input.count, 5) }, (_, index) => ({
    id: `${input.method}_${String(index + 1).padStart(3, "0")}`,
    input: { prompt: `Synthetic ${input.method} case ${index + 1}` },
    expectedOutput: { behavior: "answer" },
    metadata: {
      sourceType: "synthetic",
      method: input.method,
      generationMode: "fallback",
      generationNote:
        "Fallback case created because the LLM call was unavailable or returned no usable test cases.",
      difficulty:
        index % 3 === 0 ? "easy" : index % 3 === 1 ? "medium" : "hard",
    },
  }));
}

function normalizeCases(
  input: SynthetizerInput,
  payload: LlmSyntheticPayload,
): SyntheticTestCase[] {
  const rawCases = Array.isArray(payload.test_cases) ? payload.test_cases : [];
  return rawCases
    .filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry) && typeof entry === "object",
    )
    .map((entry, index): SyntheticTestCase => {
      const metadata =
        entry["metadata"] &&
        typeof entry["metadata"] === "object" &&
        !Array.isArray(entry["metadata"])
          ? (entry["metadata"] as FreeformMetadata)
          : {};
      return {
        id:
          typeof entry["id"] === "string" && entry["id"].trim()
            ? entry["id"]
            : `${input.method}_${String(index + 1).padStart(3, "0")}`,
        input: entry["input"],
        expectedOutput: entry["expectedOutput"] ?? entry["expected_output"],
        metadata: {
          ...metadata,
          sourceType: "synthetic",
          method: input.method,
        },
      };
    })
    .filter(
      (entry) =>
        entry.input !== undefined && entry.expectedOutput !== undefined,
    )
    .slice(0, input.count);
}

function caseMetadata(
  input: SynthetizerInput,
  caseItem: SyntheticTestCase,
  generationMode: GenerationMode,
): FreeformMetadata {
  return {
    ...caseItem.metadata,
    generatedBy: "synthetizer",
    generationMode,
    requestedMethod: input.method,
    requestedTurnType: input.turnType ?? "single-turn",
    createdReason:
      generationMode === "llm"
        ? "Synthetic eval row generated by LLM from the provided method inputs."
        : "Synthetic eval row created by fallback because the LLM call was unavailable or returned no usable cases.",
    ...sourceSummary(input),
  };
}

function toSingleTurnRows(
  input: SynthetizerInput,
  cases: SyntheticTestCase[],
  generationMode: GenerationMode,
): SingleTurnDatasetRow[] {
  return cases.map((caseItem) => ({
    id: caseItem.id,
    input:
      typeof caseItem.input === "string"
        ? caseItem.input
        : JSON.stringify(caseItem.input),
    groundTruth:
      typeof caseItem.expectedOutput === "string"
        ? caseItem.expectedOutput
        : JSON.stringify(caseItem.expectedOutput),
    metadata: caseMetadata(input, caseItem, generationMode),
  }));
}

function datasetSourceMetadata(
  input: SynthetizerInput,
  generationMode: GenerationMode,
): FreeformMetadata {
  return {
    method: input.method,
    turnType: input.turnType ?? "single-turn",
    generatedBy: "synthetizer",
    generationMode,
    requestedCount: input.count,
    createdReason:
      generationMode === "llm"
        ? "Synthetic dataset generated by LLM from the provided method inputs."
        : "Synthetic dataset created with fallback cases because the LLM produced no usable output.",
    ...sourceSummary(input),
  };
}

async function pushCases(
  input: SynthetizerInput,
  cases: SyntheticTestCase[],
  generationMode: GenerationMode,
): Promise<string> {
  const datasetName =
    input.datasetName ??
    `synthetic-${input.turnType ?? "single-turn"}-${input.method}`;

  if (input.turnType === "multi-turn") {
    const client = new EvalClient(
      input.baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097",
    );
    const datasetId = await client.findOrCreateConversationDataset(
      datasetName,
      input.description ?? `Synthetic ${input.method} dataset.`,
      input.projectId ?? process.env["EVAL_PROJECT_ID"],
      "synthetic",
      datasetSourceMetadata(input, generationMode),
    );
    await client.addConversationRowsToDataset({
      datasetId,
      versionLabel: input.method,
      versionMetadata: datasetSourceMetadata(input, generationMode),
      rows: cases.map((caseItem) => ({
        turns: Array.isArray(caseItem.input)
          ? (
              caseItem.input as Array<{ input: string; groundTruth?: string }>
            ).map((turn) => ({
              input: turn.input,
              groundTruth:
                turn.groundTruth ?? JSON.stringify(caseItem.expectedOutput),
            }))
          : [
              {
                input:
                  typeof caseItem.input === "string"
                    ? caseItem.input
                    : JSON.stringify(caseItem.input),
                groundTruth:
                  typeof caseItem.expectedOutput === "string"
                    ? caseItem.expectedOutput
                    : JSON.stringify(caseItem.expectedOutput),
              },
            ],
        metadata: caseMetadata(input, caseItem, generationMode),
      })),
    });
    return datasetId;
  }

  const dataset = await createDataset(
    toSingleTurnRows(input, cases, generationMode),
    datasetName,
    {
      baseUrl: input.baseUrl,
      projectId: input.projectId,
      description: input.description ?? `Synthetic ${input.method} dataset.`,
      sourceType: "synthetic",
      sourceMetadata: datasetSourceMetadata(input, generationMode),
      versionLabel: input.method,
      versionMetadata: datasetSourceMetadata(input, generationMode),
    },
  );
  return dataset.id;
}

export async function synthetizer(
  input: SynthetizerInput,
): Promise<SynthetizerOutput> {
  const prompt = buildPrompt(input);
  const payload = await requestJsonFromLlm<LlmSyntheticPayload>({
    config: resolveSyntheticLlmConfig(input.llm),
    systemPrompt: prompt.system,
    userPrompt: prompt.user,
    fallback: () => ({ test_cases: fallbackCases(input) }),
  });

  const cases = normalizeCases(input, payload);
  const resolvedCases = cases.length > 0 ? cases : fallbackCases(input);
  const generationMode: GenerationMode = resolvedCases.some(
    (caseItem) => caseItem.metadata["generationMode"] === "fallback",
  )
    ? "fallback"
    : "llm";
  const backendDatasetId = input.pushToBackend
    ? await pushCases(input, resolvedCases, generationMode)
    : undefined;

  const datasetName =
    input.datasetName ??
    `synthetic-${input.turnType ?? "single-turn"}-${input.method}`;
  if (backendDatasetId) {
    console.log(
      `[synthetizer] Created/updated backend dataset "${datasetName}" (${backendDatasetId}) with ${resolvedCases.length} ${generationMode} case(s).`,
    );
  } else {
    console.log(
      `[synthetizer] Generated ${resolvedCases.length} ${generationMode} case(s) for "${datasetName}" without backend push.`,
    );
  }

  return {
    cases: resolvedCases,
    datasetName,
    backendDatasetId,
  };
}
