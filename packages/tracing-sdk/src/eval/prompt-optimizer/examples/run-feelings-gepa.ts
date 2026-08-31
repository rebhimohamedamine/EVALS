/**
 * PromptOptimizer smoke against Ollama Cloud (OpenAI-compatible API).
 *
 *   cd packages/tracing-sdk
 *   set OLLAMA_API_KEY=...
 *   set OLLAMA_MODEL=deepseek-v4-flash   # optional
 *   pnpm exec tsx src/eval/prompt-optimizer/examples/run-feelings-gepa.ts
 */
import {
  GEPA,
  MIPROv2,
  Prompt,
  PromptOptimizer,
  type ModelCallback,
  type OptimizerModel,
} from "../index";

const apiKey = process.env.OLLAMA_API_KEY?.trim();
if (!apiKey) {
  throw new Error(
    "Set OLLAMA_API_KEY (Ollama Cloud). No offline/heuristic fallback.",
  );
}

const baseUrl = (
  process.env.OLLAMA_BASE_URL?.trim() || "https://ollama.com/v1"
).replace(/\/$/, "");
const model = process.env.OLLAMA_MODEL?.trim() || "deepseek-v4-flash";

const goldens = [
  {
    id: "happy-1",
    input: "I finally got the promotion I wanted!",
    groundTruth: "happy",
  },
  {
    id: "sad-1",
    input: "I miss my old friends and feel alone.",
    groundTruth: "sad",
  },
  {
    id: "angry-1",
    input: "This is ridiculous. Nobody listened to me again.",
    groundTruth: "angry",
  },
  {
    id: "anxious-1",
    input: "I cannot stop thinking something will go wrong.",
    groundTruth: "anxious",
  },
  {
    id: "neutral-1",
    input: "The meeting starts at 3pm.",
    groundTruth: "neutral",
  },
  {
    id: "happy-2",
    input: "I am so relieved and excited that the test passed.",
    groundTruth: "happy",
  },
];

const basePrompt = new Prompt({
  textTemplate: [
    // Intentionally weak seed so GEPA/MIPROv2 have room to climb.
    "Guess the vibe of this text. Be creative. Add punctuation.",
    "Text: {{input}}",
  ].join("\n"),
});

async function ollamaChat(
  messages: Array<{ role: string; content: string }>,
): Promise<string> {
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, temperature: 0, messages }),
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
  async generate(text) {
    return ollamaChat([{ role: "user", content: text }]);
  },
};

const localMetrics = [
  {
    name: "label_exact_match",
    async score({ expected, actual }: { expected?: string; actual: string }) {
      return expected?.trim().toLowerCase() === actual.trim().toLowerCase()
        ? 1
        : 0;
    },
  },
];

console.log(`mode=ollama-cloud model=${model} baseUrl=${baseUrl}`);

const gepa = new PromptOptimizer({
  goldens,
  localMetrics,
  modelCallback,
  optimizerModel,
  algorithm: new GEPA({
    iterations: 3,
    paretoSize: 2,
    minibatchSize: 3,
    patience: 2,
  }),
  asyncConfig: { maxConcurrent: 2 },
  displayConfig: {
    statusCallback: (event) => {
      if (
        event.type === "accepted" ||
        event.type === "done" ||
        event.type === "phase"
      ) {
        console.log("[gepa]", event);
      }
    },
  },
});

const { bestPrompt: gepaBest, report: gepaReport } =
  await gepa.optimizeWithReport(basePrompt);

console.log("\n=== GEPA best ===\n");
console.log(gepaBest.toText());
console.log("\nbestId=", gepaReport.bestId);
console.log("accepted=", gepaReport.acceptedIterations.length);
console.log("usage=", gepaReport.usage);

const mipro = new PromptOptimizer({
  goldens,
  localMetrics,
  modelCallback,
  optimizerModel,
  algorithm: new MIPROv2({
    numCandidates: 3,
    numTrials: 4,
    minibatchSize: 3,
    minibatchFullEvalSteps: 2,
    maxBootstrappedDemos: 1,
    maxLabeledDemos: 1,
    numDemonstrationSets: 2,
    searchStrategy: "tpe",
  }),
  asyncConfig: { maxConcurrent: 2 },
  displayConfig: {
    statusCallback: (event) => {
      if (event.type === "phase" || event.type === "done") {
        console.log("[mipro]", event);
      }
    },
  },
});

const { bestPrompt: miproBest, report: miproReport } =
  await mipro.optimizeWithReport(basePrompt);

console.log("\n=== MIPROv2 best ===\n");
console.log(miproBest.toText());
console.log("\nbestId=", miproReport.bestId);
console.log("usage=", miproReport.usage);
