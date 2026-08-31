import {
  EvalDataset,
  GEPA,
  MIPROv2,
  Prompt,
  PromptOptimizer,
  type ModelCallback,
  type OptimizerModel,
} from "../../index";

const feelingsDataset = new EvalDataset({
  name: "feelings-classification",
  description:
    "Classify user text into happy, sad, angry, anxious, or neutral.",
  rows: [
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
  ],
});

const basePrompt = new Prompt({
  textTemplate: [
    "Classify the feeling in this text.",
    "",
    "Allowed labels: happy, sad, angry, anxious, neutral.",
    "Return only one label.",
    "",
    "Text: {{input}}",
  ].join("\n"),
});

const modelCallback: ModelCallback = async (prompt, golden) => {
  const rendered = prompt.interpolate({ input: golden.input }).toText();
  return fakeClassifier(rendered, golden.input);
};

const optimizerModel: OptimizerModel = {
  async generate(text: string) {
    if (text.includes("Propose")) {
      return [
        "You are a precise emotion classifier. Return exactly one allowed label.",
        "Classify the dominant feeling, not the topic. Use neutral for factual statements.",
        "Choose happy, sad, angry, anxious, or neutral. Output only the label.",
      ].join("\n");
    }

    return [
      "You are a precise emotion classifier.",
      "Classify the dominant feeling in the text.",
      "Allowed labels: happy, sad, angry, anxious, neutral.",
      "Use neutral for factual statements with no clear emotion.",
      "Return exactly one label and nothing else.",
      "",
      "Text: {{input}}",
    ].join("\n");
  },
};

const gepaOptimizer = new PromptOptimizer({
  dataset: feelingsDataset,
  metrics: { overall: ["exact_match", "string_similarity"] },
  localMetrics: [
    {
      name: "label_exact_match",
      async score({ expected, actual }) {
        return expected?.trim().toLowerCase() === actual.trim().toLowerCase()
          ? 1
          : 0;
      },
    },
  ],
  modelCallback,
  optimizerModel,
  algorithm: new GEPA({
    iterations: 4,
    paretoSize: 3,
    minibatchSize: 4,
  }),
});

const gepaPrompt = await gepaOptimizer.optimize(basePrompt);
console.log("GEPA optimized prompt");
console.log(gepaPrompt.toText());
console.log(JSON.stringify(gepaOptimizer.optimizationReport, null, 2));

const miproOptimizer = new PromptOptimizer({
  dataset: feelingsDataset,
  metrics: { overall: ["exact_match", "string_similarity"] },
  localMetrics: [
    {
      name: "label_exact_match",
      async score({ expected, actual }) {
        return expected?.trim().toLowerCase() === actual.trim().toLowerCase()
          ? 1
          : 0;
      },
    },
  ],
  modelCallback,
  optimizerModel,
  algorithm: new MIPROv2({
    numCandidates: 3,
    numTrials: 4,
    maxBootstrappedDemos: 1,
    maxLabeledDemos: 1,
  }),
});

const miproPrompt = await miproOptimizer.optimize(basePrompt);
console.log("MIPROv2 optimized prompt");
console.log(miproPrompt.toText());
console.log(JSON.stringify(miproOptimizer.optimizationReport, null, 2));

async function fakeClassifier(prompt: string, input: string): Promise<string> {
  const text = input.toLowerCase();
  const strict = /only one label|exactly one label|nothing else/i.test(prompt);

  if (/promotion|finally got|wanted/.test(text))
    return strict ? "happy" : "happy.";
  if (/miss|alone/.test(text)) return strict ? "sad" : "sad.";
  if (/ridiculous|nobody listened/.test(text))
    return strict ? "angry" : "angry.";
  if (/wrong|cannot stop thinking/.test(text))
    return strict ? "anxious" : "anxious.";
  return strict ? "neutral" : "neutral.";
}
