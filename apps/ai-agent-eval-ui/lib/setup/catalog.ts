export type SetupFlavour = "platform" | "coding-agent" | "mcp" | "manual";

export type CodingAgentTab = "prompt" | "skill" | "mcp";

export type SetupLanguage = "typescript" | "python";

export type SetupFramework =
  | "sdk"
  | "openai"
  | "langchain"
  | "openai-agents"
  | "otel";

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

export type SetupSkill = {
  id: string;
  label: string;
  slashCommand: string;
  /** Public AgentSkills install target (Phase 2 publish). */
  installCommand: string;
  prompt: string;
};

export const SETUP_FLAVOURS: Array<{
  id: SetupFlavour;
  title: string;
  description: string;
}> = [
  {
    id: "platform",
    title: "Via the Platform",
    description: "Create datasets, run experiments, and explore traces from the dashboard",
  },
  {
    id: "coding-agent",
    title: "Via Coding Agent",
    description: "Set up with prompts, skills, or MCP. Works with Cursor, Claude Code, and more",
  },
  {
    id: "mcp",
    title: "Via MCP",
    description: "Connect any MCP client. Cursor, Claude Desktop, VS Code, and more",
  },
  {
    id: "manual",
    title: "Manually",
    description: "Integrate the Evals SDK directly into your codebase",
  },
];

export const SETUP_LANGUAGES: Array<{ id: SetupLanguage; label: string }> = [
  { id: "typescript", label: "TypeScript" },
  { id: "python", label: "Python" },
];

export const FRAMEWORKS_BY_LANGUAGE: Record<
  SetupLanguage,
  Array<{ id: SetupFramework; label: string }>
> = {
  // First-party adapters only (see docs/framework-adapters.md).
  // Vercel AI / Mastra / LlamaIndex / etc. → use OpenTelemetry path.
  typescript: [
    { id: "sdk", label: "Tracing SDK" },
    { id: "openai", label: "OpenAI" },
    { id: "langchain", label: "LangChain / LangGraph" },
    { id: "otel", label: "OpenTelemetry" },
  ],
  python: [
    { id: "sdk", label: "Tracing SDK" },
    { id: "openai", label: "OpenAI" },
    { id: "langchain", label: "LangChain / LangGraph" },
    { id: "openai-agents", label: "OpenAI Agents" },
    { id: "otel", label: "OpenTelemetry" },
  ],
};

export const PACKAGE_MANAGERS: PackageManager[] = ["npm", "pnpm", "yarn", "bun"];

const SKILLS_REPO = "evals/evals-skills";

function skillInstall(slug: string) {
  return `npx skills add ${SKILLS_REPO}/${slug}`;
}

const DEFAULT_VERIFY_STEP = "Verify by listing recent traces for the project.";

function promptFor(
  skillLabel: string,
  slash: string,
  install: string,
  projectId: string,
  verifyStep: string = DEFAULT_VERIFY_STEP,
) {
  return [
    `Help me ${skillLabel.toLowerCase()} for this codebase using Evals.`,
    ``,
    `1. Install the skill: \`${install}\``,
    `2. Follow the skill (slash command ${slash}).`,
    `3. Use project slug \`${projectId}\`.`,
    `4. Auth via EVAL_API_KEY + EVAL_PROJECT_ID + EVAL_BASE_URL (mint a key in the Evals Setup / Settings UI if missing).`,
    `5. ${verifyStep}`,
  ].join("\n");
}

/** Static skill catalog — install targets resolve after Phase 2 publish. */
export function buildSetupSkills(projectId: string): SetupSkill[] {
  const slug = projectId.trim() || "<your-project-slug>";
  const items: Array<
    Omit<SetupSkill, "prompt"> & { promptLabel: string; verifyStep?: string }
  > = [
    {
      id: "instrumentation",
      label: "Add Evals tracing to your code",
      slashCommand: "/tracing",
      installCommand: skillInstall("evals-instrumentation"),
      promptLabel: "add Evals tracing",
    },
    {
      id: "trace",
      label: "Diagnose traces and failures",
      slashCommand: "/traces",
      installCommand: skillInstall("evals-trace"),
      promptLabel: "inspect and diagnose production traces",
    },
    {
      id: "dataset",
      label: "Build an evaluation dataset",
      slashCommand: "/dataset",
      installCommand: skillInstall("evals-dataset"),
      promptLabel: "create or import an evaluation dataset",
    },
    {
      id: "experiment",
      label: "Run experiments for your agent",
      slashCommand: "/experiments",
      installCommand: skillInstall("evals-experiment"),
      promptLabel: "run offline experiments",
    },
    {
      id: "evaluator",
      label: "Wire offline evaluators / evalSuite",
      slashCommand: "/evaluators",
      installCommand: skillInstall("evals-evaluator"),
      promptLabel: "set up offline evaluators",
    },
    {
      id: "benchmark",
      label: "Run SQL / agent benchmarks",
      slashCommand: "/benchmarks",
      installCommand: skillInstall("evals-benchmark"),
      promptLabel: "run benchmark evaluations",
    },
    {
      id: "red-team",
      label: "Red-team your agent for safety issues",
      slashCommand: "/red-team",
      installCommand: skillInstall("evals-red-team"),
      promptLabel: "run a red-team safety scan",
      verifyStep:
        "Only test an agent I own, in a sandbox. Run the skill's judge preflight before any run, then confirm the run appears under Red team for the project.",
    },
    {
      id: "level-up",
      label: "All of the above",
      slashCommand: "/level-up",
      installCommand: skillInstall("evals-instrumentation"),
      promptLabel: "fully instrument and evaluate this agent with Evals",
    },
  ];

  return items.map((item) => ({
    id: item.id,
    label: item.label,
    slashCommand: item.slashCommand,
    installCommand: item.installCommand,
    prompt: promptFor(
      item.promptLabel,
      item.slashCommand,
      item.installCommand,
      slug,
      item.verifyStep,
    ),
  }));
}

export type McpClientId = "cursor" | "claude-desktop" | "vscode";

export const MCP_CLIENTS: Array<{
  id: McpClientId;
  label: string;
  steps: string[];
  configPath: string;
}> = [
  {
    id: "cursor",
    label: "Cursor",
    configPath: ".cursor/mcp.json",
    steps: [
      "Open Cursor Settings → MCP",
      "Paste the config into .cursor/mcp.json (or add via the UI)",
      "Reload MCP servers / restart Cursor",
    ],
  },
  {
    id: "claude-desktop",
    label: "Claude Desktop",
    configPath: "claude_desktop_config.json",
    steps: [
      "Open Settings → Developer → Edit Config",
      "Paste the config into your file",
      "Restart Claude Desktop",
    ],
  },
  {
    id: "vscode",
    label: "VS Code",
    configPath: ".vscode/mcp.json",
    steps: [
      "Create .vscode/mcp.json in your workspace",
      "Paste the config",
      "Reload the window",
    ],
  },
];

export const PLATFORM_ACTIONS = [
  {
    id: "datasets",
    title: "Create a dataset",
    description: "Import cases or build from traces",
    pathSuffix: "/datasets",
  },
  {
    id: "experiments",
    title: "Run an experiment",
    description: "Compare agent versions offline",
    pathSuffix: "/experiments",
  },
  {
    id: "observability",
    title: "Explore live traces",
    description: "Open the observability stream",
    pathSuffix: "/observability/all-traces",
  },
  {
    id: "red-team",
    title: "Launch red-team",
    description: "Adversarial safety runs",
    pathSuffix: "/red-team",
  },
] as const;
