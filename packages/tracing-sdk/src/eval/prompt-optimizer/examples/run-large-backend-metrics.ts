/**
 * Large-dataset PromptOptimizer using real evals backend metrics.
 *
 *   set OLLAMA_API_KEY=...
 *   set EVAL_API_KEY=<minted key>
 *   # backend on :4097
 *   pnpm exec tsx src/eval/prompt-optimizer/examples/run-large-backend-metrics.ts
 */
import {
  EvalDataset,
  GEPA,
  Prompt,
  PromptOptimizer,
  type ModelCallback,
  type OptimizerModel,
} from "../../index";

const OLLAMA_API_KEY = process.env.OLLAMA_API_KEY?.trim();
if (!OLLAMA_API_KEY) throw new Error("Set OLLAMA_API_KEY");

const OLLAMA_BASE_URL = (
  process.env.OLLAMA_BASE_URL ?? "https://ollama.com/v1"
).replace(/\/$/, "");
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "deepseek-v4-flash";
const EVALS_BASE_URL = (
  process.env.EVALS_API_BASE_URL ?? "http://localhost:4097"
).replace(/\/$/, "");
const PROJECT_ID = process.env.PROMPT_OPT_PROJECT_ID ?? "default";
const GOLDEN_COUNT = Math.max(
  20,
  Number(process.env.PROMPT_OPT_GOLDEN_COUNT ?? "500") || 500,
);

const LABELS = ["happy", "sad", "angry", "anxious", "neutral"] as const;
const TEMPLATES: Record<(typeof LABELS)[number], string[]> = {
  happy: [
    "I just got amazing news about {thing}!",
    "Feeling great after {thing} went so well.",
  ],
  sad: [
    "I feel empty after losing {thing}.",
    "I miss {thing} more than I expected.",
  ],
  angry: [
    "I am furious that {thing} happened again.",
    "This is ridiculous — {thing} should never fly.",
  ],
  anxious: [
    "I can't stop worrying that {thing} will fail.",
    "What if {thing} goes wrong tomorrow?",
  ],
  neutral: [
    "The meeting about {thing} is at 3pm.",
    "{thing} was updated in the system.",
  ],
};
const THINGS = [
  "the launch",
  "the interview",
  "the budget review",
  "the migration",
  "the contract",
  "the demo",
  "the release",
  "the support ticket",
];

const largeDataset = new EvalDataset({
  name: `prompt-opt-large-${GOLDEN_COUNT}`,
  description: "Large synthetic feelings set for PromptOptimizer + backend metrics",
  rows: Array.from({ length: GOLDEN_COUNT }, (_, i) => {
    const label = LABELS[i % LABELS.length]!;
    const template = TEMPLATES[label][i % TEMPLATES[label].length]!;
    const thing = THINGS[i % THINGS.length]!;
    return {
      id: `g-${i}`,
      input: template.replace("{thing}", thing),
      groundTruth: label,
    };
  }),
});

const basePrompt = new Prompt({
  textTemplate: [
    "Guess the vibe of this text. Be creative. Add punctuation.",
    "Text: {{input}}",
  ].join("\n"),
});

async function ollamaChat(
  messages: Array<{ role: string; content: string }>,
): Promise<string> {
  const response = await fetch(`${OLLAMA_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${OLLAMA_API_KEY}`,
    },
    body: JSON.stringify({ model: OLLAMA_MODEL, temperature: 0, messages }),
  });
  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(json.error?.message ?? `Ollama Cloud ${response.status}`);
  }
  return json.choices?.[0]?.message?.content?.trim() ?? "";
}

const modelCallback: ModelCallback = async (prompt, golden) => {
  const rendered = prompt.interpolate({ input: golden.input }).toText();
  return ollamaChat([{ role: "user", content: rendered }]);
};

const optimizerModel: OptimizerModel = {
  generate: (text) => ollamaChat([{ role: "user", content: text }]),
};

const optimizer = new PromptOptimizer({
  dataset: largeDataset,
  metrics: { overall: ["exact_match", "string_similarity"] },
  modelCallback,
  optimizerModel,
  algorithm: new GEPA({
    iterations: 3,
    paretoSize: 8,
    minibatchSize: 16,
    patience: 2,
  }),
  asyncConfig: { maxConcurrent: 4 },
  evalConfig: {
    useBackend: true,
    baseUrl: EVALS_BASE_URL,
    projectId: PROJECT_ID,
    datasetName: largeDataset.name,
    agentVersion: "prompt-optimizer-example",
  },
});

console.log(
  `goldens=${GOLDEN_COUNT} metrics=exact_match,string_similarity backend=${EVALS_BASE_URL}`,
);

const { bestPrompt, report } = await optimizer.optimizeWithReport(basePrompt);

console.log(bestPrompt.toText());
console.log(report.bestId, report.usage);
