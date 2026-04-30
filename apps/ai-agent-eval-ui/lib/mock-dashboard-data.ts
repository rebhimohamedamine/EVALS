import { projects } from "@/lib/mock-projects";
import {
  AnnotationItem,
  DatasetItem,
  DocItem,
  ExperimentRun,
  HelpTopic,
  MetricItem,
  PlaygroundCase,
  ProjectActivity,
  ProjectLog,
  ProjectOverviewStats,
  PromptItem,
} from "@/types/dashboard-data";

export type ObservabilityStream = {
  id: string;
  name: string;
  source: string;
  lastActivity: string;
  traceCount: number;
};

export type ObservabilityTrace = {
  traceId: string;
  streamId: string;
  sessionId: string;
  createdAt: string;
  input: {
    role: string;
    prompt: string;
    context: string;
  };
  output: string;
  agentDecision: boolean | null;
  toolErrorRate: number | null;
  toolSelectionQuality: boolean | null;
  spanCount: number;
};

export type OverviewPlayground = {
  id: string;
  name: string;
  createdBy: string;
  lastUpdated: string;
};

export type OverviewExperiment = {
  id: string;
  name: string;
  model: string;
  dataset: string;
  status: "running" | "completed" | "failed";
  score: number;
};

export type OverviewResources = {
  datasets: string[];
  prompts: string[];
  metrics: string[];
  team: Array<{ id: string; name: string; role: string }>;
};

export const projectOverviewById: Record<
  string,
  { summary: string; stats: ProjectOverviewStats; activity: ProjectActivity[] }
> = {
  "qwerty-core": {
    summary:
      "Production evaluation workflow for qwerty-core with strict latency budgets and automatic quality gates.",
    stats: {
      evaluations: 1942,
      avgLatencyMs: 318,
      passRate: 94,
      activeMonitors: 4,
    },
    activity: [
      {
        id: "act-1",
        title: "Experiment rollout completed",
        description: "Variant B became default for summarization route.",
        when: "2h ago",
      },
      {
        id: "act-2",
        title: "Prompt version updated",
        description: "System prompt v1.4 deployed to evaluation pipeline.",
        when: "1d ago",
      },
      {
        id: "act-3",
        title: "Dataset synced",
        description: "Fresh customer-support conversations imported.",
        when: "2d ago",
      },
    ],
  },
  "my-first-project": {
    summary:
      "Starter workspace that demonstrates logs, experiments, and annotations over sample datasets.",
    stats: {
      evaluations: 326,
      avgLatencyMs: 421,
      passRate: 88,
      activeMonitors: 2,
    },
    activity: [
      {
        id: "act-4",
        title: "Baseline experiment finished",
        description: "Simple chatbot baseline marked as completed.",
        when: "3h ago",
      },
      {
        id: "act-5",
        title: "Annotation batch assigned",
        description: "12 samples routed to reviewer queue.",
        when: "1d ago",
      },
      {
        id: "act-6",
        title: "Sample logs replayed",
        description: "Replayed archived traces for regression check.",
        when: "3d ago",
      },
    ],
  },
};

export const projectLogsById: Record<string, ProjectLog[]> = {
  "my-first-project": [
    {
      id: "log-1",
      timestamp: "2026-04-12 10:14:23",
      level: "info",
      message: "Evaluation run completed for /chat/respond",
      latencyMs: 280,
      tokens: 1490,
      status: "success",
    },
    {
      id: "log-2",
      timestamp: "2026-04-12 09:58:41",
      level: "warn",
      message: "Latency threshold exceeded for answer-generator",
      latencyMs: 640,
      tokens: 2012,
      status: "degraded",
    },
    {
      id: "log-3",
      timestamp: "2026-04-12 09:12:10",
      level: "error",
      message: "Prompt formatting validation failed",
      latencyMs: 129,
      tokens: 811,
      status: "failed",
    },
    {
      id: "log-4",
      timestamp: "2026-04-11 21:42:33",
      level: "info",
      message: "Cache warm-up sequence completed",
      latencyMs: 220,
      tokens: 605,
      status: "success",
    },
  ],
};

export const observabilityStreamsById: Record<string, ObservabilityStream[]> = {
  "my-first-project": [
    {
      id: "qa-chats",
      name: "Q&A Chats",
      source: "Web Chat",
      lastActivity: "2m ago",
      traceCount: 12884,
    },
    {
      id: "support-triage",
      name: "Support Triage",
      source: "Zendesk Worker",
      lastActivity: "14m ago",
      traceCount: 3962,
    },
    {
      id: "retrieval-debug",
      name: "Retrieval Debug",
      source: "RAG Service",
      lastActivity: "1h ago",
      traceCount: 2437,
    },
  ],
};

export const observabilityTracesByProjectAndStream: Record<
  string,
  Record<string, ObservabilityTrace[]>
> = {
  "my-first-project": {
    "qa-chats": [
      {
        traceId: "trace-qa-9011",
        streamId: "qa-chats",
        sessionId: "sess-qa-112",
        createdAt: "2026-04-20 11:43:15",
        input: {
          role: "user",
          prompt: "Can I transfer money internationally from a savings account?",
          context: "customer_tier=premium; locale=en-US; policy_set=banking-v5",
        },
        output:
          "Yes. International transfers are supported from eligible savings accounts. I verified your region and shared transfer limits, fees, and the compliance checks that may apply.",
        agentDecision: true,
        toolErrorRate: 0,
        toolSelectionQuality: true,
        spanCount: 14,
      },
      {
        traceId: "trace-qa-9010",
        streamId: "qa-chats",
        sessionId: "sess-qa-112",
        createdAt: "2026-04-20 11:41:02",
        input: {
          role: "user",
          prompt: "Why was my transfer paused?",
          context: "intent=risk-review; account_age_days=12; transfer_value=14000",
        },
        output:
          "The transfer was paused for additional verification due to the transaction amount and recent account creation. I requested a manual review and shared next steps.",
        agentDecision: true,
        toolErrorRate: 0.07,
        toolSelectionQuality: null,
        spanCount: 19,
      },
      {
        traceId: "trace-qa-9008",
        streamId: "qa-chats",
        sessionId: "sess-qa-108",
        createdAt: "2026-04-20 10:58:40",
        input: {
          role: "user",
          prompt: "Show me mortgage rates for first-time buyers in Cairo.",
          context: "geo=EG-CAI; product=mortgage; campaign=first-home",
        },
        output:
          "I fetched the current mortgage tiers and compared fixed vs variable options. The best first-time package starts at 7.8% APR with income verification.",
        agentDecision: false,
        toolErrorRate: 0.25,
        toolSelectionQuality: false,
        spanCount: 22,
      },
      {
        traceId: "trace-qa-9004",
        streamId: "qa-chats",
        sessionId: "sess-qa-101",
        createdAt: "2026-04-20 09:17:11",
        input: {
          role: "user",
          prompt: "What documents do I need for a car loan?",
          context: "intent=loan-application; channel=mobile",
        },
        output:
          "You will usually need proof of ID, income statements, bank statements, and a vehicle quotation. I included optional documents that can speed up approval.",
        agentDecision: true,
        toolErrorRate: null,
        toolSelectionQuality: true,
        spanCount: 11,
      },
      {
        traceId: "trace-qa-8999",
        streamId: "qa-chats",
        sessionId: "sess-qa-097",
        createdAt: "2026-04-20 08:31:02",
        input: {
          role: "user",
          prompt: "Can I dispute a card charge from yesterday?",
          context: "card_network=visa; transaction_age_hours=19",
        },
        output:
          "Yes, I started the dispute flow and explained the evidence checklist. You should receive a confirmation email within 5 minutes.",
        agentDecision: true,
        toolErrorRate: 0.04,
        toolSelectionQuality: true,
        spanCount: 16,
      },
      {
        traceId: "trace-qa-8993",
        streamId: "qa-chats",
        sessionId: "sess-qa-094",
        createdAt: "2026-04-20 07:52:48",
        input: {
          role: "user",
          prompt: "Reset my app login, I forgot my PIN.",
          context: "auth_state=locked; failed_attempts=5",
        },
        output:
          "I generated a secure reset path and asked for identity verification before PIN reset.",
        agentDecision: true,
        toolErrorRate: 0,
        toolSelectionQuality: true,
        spanCount: 9,
      },
      {
        traceId: "trace-qa-8986",
        streamId: "qa-chats",
        sessionId: "sess-qa-087",
        createdAt: "2026-04-20 06:43:09",
        input: {
          role: "user",
          prompt: "Give me spending insights for March.",
          context: "analytics=true; month=2026-03",
        },
        output:
          "Your top categories were groceries, transportation, and utilities. Overall spending decreased by 8.4% compared to February.",
        agentDecision: true,
        toolErrorRate: 0.12,
        toolSelectionQuality: null,
        spanCount: 21,
      },
      {
        traceId: "trace-qa-8978",
        streamId: "qa-chats",
        sessionId: "sess-qa-079",
        createdAt: "2026-04-20 05:22:31",
        input: {
          role: "user",
          prompt: "I need IBAN details for my new account.",
          context: "account_state=active; channel=web",
        },
        output:
          "I displayed your IBAN and gave secure sharing guidelines.",
        agentDecision: true,
        toolErrorRate: 0,
        toolSelectionQuality: true,
        spanCount: 8,
      },
      {
        traceId: "trace-qa-8969",
        streamId: "qa-chats",
        sessionId: "sess-qa-072",
        createdAt: "2026-04-20 04:19:58",
        input: {
          role: "user",
          prompt: "How much is my monthly minimum payment?",
          context: "product=credit-card; cycle=apr-2026",
        },
        output:
          "Your minimum due is 1,250 EGP by April 26. I also suggested autopay to avoid late fees.",
        agentDecision: true,
        toolErrorRate: 0,
        toolSelectionQuality: true,
        spanCount: 10,
      },
      {
        traceId: "trace-qa-8962",
        streamId: "qa-chats",
        sessionId: "sess-qa-071",
        createdAt: "2026-04-20 03:11:27",
        input: {
          role: "user",
          prompt: "Can you explain why my request timed out?",
          context: "incident=timeout-spike; backend=loan-api",
        },
        output:
          "The request timed out while waiting for the external loan service. I suggested retry logic and a fallback answer path.",
        agentDecision: false,
        toolErrorRate: 0.4,
        toolSelectionQuality: false,
        spanCount: 24,
      },
      {
        traceId: "trace-qa-8958",
        streamId: "qa-chats",
        sessionId: "sess-qa-067",
        createdAt: "2026-04-20 02:06:44",
        input: {
          role: "user",
          prompt: "Open a fixed deposit with 50,000 EGP.",
          context: "kyc=verified; limit_profile=gold",
        },
        output:
          "I initiated the fixed deposit setup and listed available tenures with expected returns.",
        agentDecision: true,
        toolErrorRate: 0.03,
        toolSelectionQuality: true,
        spanCount: 13,
      },
      {
        traceId: "trace-qa-8950",
        streamId: "qa-chats",
        sessionId: "sess-qa-061",
        createdAt: "2026-04-20 01:42:13",
        input: {
          role: "user",
          prompt: "Is there a fee for instant transfer?",
          context: "transfer_channel=instant; account_type=current",
        },
        output:
          "Instant transfers are free up to 5 transactions monthly, then a small fee applies per transfer.",
        agentDecision: true,
        toolErrorRate: 0,
        toolSelectionQuality: true,
        spanCount: 7,
      },
    ],
    "support-triage": [
      {
        traceId: "trace-st-5102",
        streamId: "support-triage",
        sessionId: "sess-st-233",
        createdAt: "2026-04-20 11:37:12",
        input: {
          role: "system",
          prompt: "Classify incoming ticket severity and route to specialist queue.",
          context: "ticket_channel=email; language=en; product=cards",
        },
        output: "Routed to Fraud Specialist queue with severity high and required callbacks.",
        agentDecision: true,
        toolErrorRate: 0.05,
        toolSelectionQuality: true,
        spanCount: 18,
      },
      {
        traceId: "trace-st-5099",
        streamId: "support-triage",
        sessionId: "sess-st-231",
        createdAt: "2026-04-20 10:52:47",
        input: {
          role: "system",
          prompt: "Extract ticket entities and route intent.",
          context: "ticket_channel=chat; language=ar; product=loans",
        },
        output: "Intent classifier confidence dropped below threshold; routed to manual review.",
        agentDecision: false,
        toolErrorRate: 0.31,
        toolSelectionQuality: false,
        spanCount: 27,
      },
    ],
    "retrieval-debug": [
      {
        traceId: "trace-rg-2033",
        streamId: "retrieval-debug",
        sessionId: "sess-rg-088",
        createdAt: "2026-04-20 11:11:54",
        input: {
          role: "system",
          prompt: "Run retrieval and evaluate grounding confidence.",
          context: "index=v2-finance; top_k=8; reranker=enabled",
        },
        output: "Retrieved 8 chunks with 0.82 grounding confidence. Recommended answer generation.",
        agentDecision: true,
        toolErrorRate: 0.09,
        toolSelectionQuality: true,
        spanCount: 20,
      },
      {
        traceId: "trace-rg-2028",
        streamId: "retrieval-debug",
        sessionId: "sess-rg-083",
        createdAt: "2026-04-20 09:29:08",
        input: {
          role: "system",
          prompt: "Fetch sources for unsupported card withdrawal question.",
          context: "index=v2-finance; top_k=5; reranker=disabled",
        },
        output: "No relevant chunks found, fallback answer with clarification prompt issued.",
        agentDecision: null,
        toolErrorRate: null,
        toolSelectionQuality: null,
        spanCount: 6,
      },
    ],
  },
};

export const overviewPlaygroundsById: Record<string, OverviewPlayground[]> = {
  "my-first-project": [
    {
      id: "ov-pg-1",
      name: "RAG Experiment",
      createdBy: "Ahmed",
      lastUpdated: "6h ago",
    },
    {
      id: "ov-pg-2",
      name: "Customer Support Agent",
      createdBy: "Platform Team",
      lastUpdated: "1d ago",
    },
  ],
};

export const overviewExperimentsById: Record<string, OverviewExperiment[]> = {
  "my-first-project": [],
  "qwerty-core": [
    {
      id: "ov-exp-1",
      name: "Policy Assistant Eval",
      model: "gpt-4.1-mini",
      dataset: "Policy Q&A Gold",
      status: "completed",
      score: 0.91,
    },
  ],
};

export const overviewResourcesById: Record<string, OverviewResources> = {
  "my-first-project": {
    datasets: ["Customer Support Dataset", "RAG Benchmark Dataset"],
    prompts: ["Support Agent Prompt", "RAG Retrieval Prompt"],
    metrics: ["Accuracy", "Hallucination Score", "Answer Relevance"],
    team: [
      { id: "tm-1", name: "Ahmed", role: "Owner" },
      { id: "tm-2", name: "Nora", role: "Evaluator" },
      { id: "tm-3", name: "Omar", role: "Prompt Engineer" },
    ],
  },
};

export const playgroundCasesById: Record<string, PlaygroundCase[]> = {
  "my-first-project": [
    {
      id: "pg-1",
      title: "Customer refund request",
      input: "A customer asks for a refund after receiving a damaged item.",
      output:
        "Acknowledge the issue, apologize, confirm refund eligibility, and provide the return path with timeline.",
      score: 91,
      updatedAt: "2h ago",
    },
    {
      id: "pg-2",
      title: "Billing address update",
      input: "User wants to update billing details without replacing card info.",
      output:
        "Guide user to billing settings and verify account ownership before applying changes.",
      score: 87,
      updatedAt: "1d ago",
    },
  ],
};

export const experimentRunsById: Record<string, ExperimentRun[]> = {
  "my-first-project": [
    {
      id: "exp-1",
      name: "Baseline Prompt Sweep",
      variant: "v1.4",
      status: "completed",
      score: 89,
      createdAt: "Apr 12",
    },
    {
      id: "exp-2",
      name: "Safety Classifier A/B",
      variant: "variant-b",
      status: "running",
      score: 76,
      createdAt: "Apr 11",
    },
    {
      id: "exp-3",
      name: "Tool-call Recovery",
      variant: "v2.0-rc",
      status: "failed",
      score: 42,
      createdAt: "Apr 10",
    },
  ],
};

export const annotationsById: Record<string, AnnotationItem[]> = {
  "my-first-project": [
    {
      id: "ann-1",
      label: "Incorrect entity",
      span: "Order #13888",
      reviewer: "Nora",
      priority: "high",
      resolved: false,
      updatedAt: "40m ago",
    },
    {
      id: "ann-2",
      label: "Tone mismatch",
      span: "Please calm down",
      reviewer: "Omar",
      priority: "medium",
      resolved: false,
      updatedAt: "2h ago",
    },
    {
      id: "ann-3",
      label: "Approved response",
      span: "Refund approved in 3 days",
      reviewer: "Sara",
      priority: "low",
      resolved: true,
      updatedAt: "1d ago",
    },
  ],
};

export const datasets: DatasetItem[] = [
  {
    id: "ds-1",
    name: "Support Tickets v3",
    kind: "chat",
    rows: 12450,
    owner: "Support Ops",
    updatedAt: "3h ago",
  },
  {
    id: "ds-2",
    name: "Invoice OCR Bench",
    kind: "multimodal",
    rows: 1820,
    owner: "Data Team",
    updatedAt: "1d ago",
  },
  {
    id: "ds-3",
    name: "Policy Q&A Gold",
    kind: "text",
    rows: 6400,
    owner: "Research",
    updatedAt: "3d ago",
  },
];

export const promptLibrary: PromptItem[] = [
  {
    id: "pr-1",
    name: "Support System Prompt",
    category: "system",
    version: "v1.4",
    updatedAt: "2h ago",
    favorite: true,
  },
  {
    id: "pr-2",
    name: "Hallucination Evaluator",
    category: "evaluation",
    version: "v2.1",
    updatedAt: "1d ago",
    favorite: false,
  },
  {
    id: "pr-3",
    name: "Intent Router",
    category: "routing",
    version: "v0.9",
    updatedAt: "2d ago",
    favorite: true,
  },
];

export const metrics: MetricItem[] = [
  {
    id: "m-1",
    name: "Answer Correctness",
    score: 0.94,
    trend: "up",
    updatedAt: "1h ago",
  },
  {
    id: "m-2",
    name: "Groundedness",
    score: 0.9,
    trend: "up",
    updatedAt: "2h ago",
  },
  {
    id: "m-3",
    name: "Latency SLA",
    score: 0.76,
    trend: "down",
    updatedAt: "4h ago",
  },
  {
    id: "m-4",
    name: "Safety Violations",
    score: 0.97,
    trend: "flat",
    updatedAt: "1d ago",
  },
];

export const docs: DocItem[] = [
  {
    id: "doc-1",
    title: "Getting Started with Evaluations",
    category: "Guides",
    description: "Set up projects, connect logs, and run your first eval in under 10 minutes.",
    readTime: "6 min",
  },
  {
    id: "doc-2",
    title: "TypeScript SDK Quickstart",
    category: "SDK",
    description: "Integrate tracing and custom metrics from your Next.js app.",
    readTime: "8 min",
  },
  {
    id: "doc-3",
    title: "Metrics API Reference",
    category: "API",
    description: "Complete endpoint reference for metrics, experiments, and datasets.",
    readTime: "12 min",
  },
  {
    id: "doc-4",
    title: "Prompt Versioning Patterns",
    category: "Best Practices",
    description: "Production-safe workflows for prompt iteration and rollouts.",
    readTime: "7 min",
  },
];

export const helpTopics: HelpTopic[] = [
  {
    id: "help-1",
    question: "How do I connect logs from my app?",
    answer:
      "Install the SDK, initialize tracing, and use the project API key from your dashboard settings.",
  },
  {
    id: "help-2",
    question: "Can I compare prompt versions side by side?",
    answer:
      "Yes. Create an experiment run, assign each prompt variant, and compare score distributions.",
  },
  {
    id: "help-3",
    question: "How are sample projects different from real projects?",
    answer:
      "Sample projects include seed data and preconfigured metrics, while real projects connect to your own traces.",
  },
];

const defaultProjectId = "my-first-project";

function pickProjectData<T>(data: Record<string, T>, id: string): T {
  return data[id] ?? data[defaultProjectId];
}

export function getProjectById(id: string) {
  return projects.find((project) => project.id === id);
}

export function getProjectOverview(id: string) {
  return pickProjectData(projectOverviewById, id);
}

export function getProjectLogs(id: string) {
  return pickProjectData(projectLogsById, id);
}

export function getObservabilityStreams(id: string) {
  return pickProjectData(observabilityStreamsById, id);
}

export function getObservabilityStreamById(projectId: string, streamId: string) {
  const streams = getObservabilityStreams(projectId);

  return streams.find((stream) => stream.id === streamId) ?? streams[0] ?? null;
}

export function getObservabilityTraces(projectId: string, streamId: string) {
  const projectStreams =
    observabilityTracesByProjectAndStream[projectId] ??
    observabilityTracesByProjectAndStream[defaultProjectId];

  if (!projectStreams) {
    return [] as ObservabilityTrace[];
  }

  return projectStreams[streamId] ?? Object.values(projectStreams)[0] ?? [];
}

export function getObservabilityTraceById(projectId: string, traceId: string) {
  const projectStreams =
    observabilityTracesByProjectAndStream[projectId] ??
    observabilityTracesByProjectAndStream[defaultProjectId];

  if (!projectStreams) {
    return null;
  }

  for (const traces of Object.values(projectStreams)) {
    const trace = traces.find((row) => row.traceId === traceId);

    if (trace) {
      return trace;
    }
  }

  return null;
}

export function getOverviewPlaygrounds(id: string) {
  return pickProjectData(overviewPlaygroundsById, id);
}

export function getOverviewExperiments(id: string) {
  return pickProjectData(overviewExperimentsById, id);
}

export function getOverviewResources(id: string) {
  return pickProjectData(overviewResourcesById, id);
}

export function getPlaygroundCases(id: string) {
  return pickProjectData(playgroundCasesById, id);
}

export function getExperimentRuns(id: string) {
  return pickProjectData(experimentRunsById, id);
}

export function getAnnotations(id: string) {
  return pickProjectData(annotationsById, id);
}
