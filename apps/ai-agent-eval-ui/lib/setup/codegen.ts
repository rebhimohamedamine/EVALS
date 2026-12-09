import type { PackageManager, SetupFramework, SetupLanguage } from "@/lib/setup/catalog";

export type CodegenInput = {
  language: SetupLanguage;
  framework: SetupFramework;
  packageManager: PackageManager;
  projectId: string;
  baseUrl: string;
};

function installLine(manager: PackageManager, packages: string): string {
  switch (manager) {
    case "npm":
      return `npm i ${packages}`;
    case "pnpm":
      return `pnpm add ${packages}`;
    case "yarn":
      return `yarn add ${packages}`;
    case "bun":
      return `bun add ${packages}`;
  }
}

export function buildInstallCommand(input: CodegenInput): string {
  if (input.language === "python") {
    if (input.framework === "openai") return `pip install 'evals[openai]'`;
    if (input.framework === "langchain") return `pip install 'evals[langchain]'`;
    if (input.framework === "openai-agents") return `pip install 'evals[agents]'`;
    // No evals[otel] extra — otel helper needs opentelemetry packages separately.
    if (input.framework === "otel") {
      return "pip install evals opentelemetry-sdk opentelemetry-exporter-otlp-proto-http";
    }
    return `pip install evals`;
  }

  if (input.framework === "openai") {
    return installLine(input.packageManager, "@evals/tracing-sdk openai");
  }
  if (input.framework === "langchain") {
    return installLine(input.packageManager, "@evals/tracing-sdk @langchain/core");
  }
  if (input.framework === "otel") {
    return installLine(
      input.packageManager,
      "@evals/tracing-sdk @opentelemetry/sdk-trace-node @opentelemetry/exporter-trace-otlp-http",
    );
  }
  return installLine(input.packageManager, "@evals/tracing-sdk");
}

export function buildIntegrationSnippet(input: CodegenInput): { filename: string; code: string } {
  const projectId = input.projectId.trim() || "my-project";
  const baseUrl = input.baseUrl.replace(/\/+$/, "") || "http://localhost:4097";

  if (input.language === "python") {
    return {
      filename: "main.py",
      code: pythonSnippet(input.framework, projectId, baseUrl),
    };
  }

  return {
    filename: "app.ts",
    code: typescriptSnippet(input.framework, projectId, baseUrl),
  };
}

function typescriptSnippet(framework: SetupFramework, projectId: string, baseUrl: string): string {
  if (framework === "openai") {
    return `import OpenAI from "openai";
import { TracingSdk } from "@evals/tracing-sdk";
import { wrapOpenAI } from "@evals/tracing-sdk/openai";

const tracing = new TracingSdk({
  baseUrl: process.env.EVAL_BASE_URL ?? "${baseUrl}",
  apiKey: process.env.EVAL_API_KEY!,
  failSilently: true,
});

const session = await tracing.startTrace({
  projectId: process.env.EVAL_PROJECT_ID ?? "${projectId}",
  agentVersion: "dev",
  modelName: "gpt-4o-mini",
  input: "hello",
});

const client = wrapOpenAI(new OpenAI(), { session });
const completion = await client.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "hello" }],
});

await session.complete({ output: completion.choices[0]?.message?.content });
await tracing.flush();
`;
  }

  if (framework === "langchain") {
    return `import { TracingSdk } from "@evals/tracing-sdk";
import { EvalsCallbackHandler } from "@evals/tracing-sdk/langchain";

const tracing = new TracingSdk({
  baseUrl: process.env.EVAL_BASE_URL ?? "${baseUrl}",
  apiKey: process.env.EVAL_API_KEY!,
  failSilently: true,
});

const session = await tracing.startTrace({
  projectId: process.env.EVAL_PROJECT_ID ?? "${projectId}",
  agentVersion: "dev",
  input: "hello",
});

const handler = new EvalsCallbackHandler({ session });
// Pass \`handler\` into LangChain / LangGraph invoke options: { callbacks: [handler] }
await session.complete({ output: "done" });
await tracing.flush();
`;
  }

  if (framework === "otel") {
    return `import { setupEvalsOtel } from "@evals/tracing-sdk/otel";

await setupEvalsOtel({
  baseUrl: process.env.EVAL_BASE_URL ?? "${baseUrl}",
  apiKey: process.env.EVAL_API_KEY!,
  projectId: process.env.EVAL_PROJECT_ID ?? "${projectId}",
  serviceName: "my-agent",
});

// Your framework's OTEL instrumentation (Vercel AI experimental_telemetry,
// Mastra, OpenInference, …) now exports to POST ${baseUrl}/v1/traces
`;
  }

  return `import { TracingSdk } from "@evals/tracing-sdk";

const tracing = new TracingSdk({
  baseUrl: process.env.EVAL_BASE_URL ?? "${baseUrl}",
  apiKey: process.env.EVAL_API_KEY!,
  failSilently: true,
});

async function main(input: string) {
  const session = await tracing.startTrace({
    projectId: process.env.EVAL_PROJECT_ID ?? "${projectId}",
    agentVersion: "dev",
    modelName: "unknown",
    input,
  });

  try {
    const output = { ok: true, echo: input };
    await session.complete({ output });
    return output;
  } catch (error) {
    await session.fail({
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    await tracing.flush();
  }
}

void main("hello from evals setup");
`;
}

function pythonSnippet(framework: SetupFramework, projectId: string, baseUrl: string): string {
  if (framework === "openai") {
    return `from openai import OpenAI
from evals.tracing import TracingSdk, wrap_openai

sdk = TracingSdk(
    base_url=__import__("os").environ.get("EVAL_BASE_URL", "${baseUrl}"),
    api_key=__import__("os").environ["EVAL_API_KEY"],
)
session = sdk.start_trace(
    "hello",
    project_id=__import__("os").environ.get("EVAL_PROJECT_ID", "${projectId}"),
    agent_version="dev",
    model_name="gpt-4o-mini",
)
client = wrap_openai(OpenAI(), session=session)
completion = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "hello"}],
)
session.complete(output=completion.choices[0].message.content)
sdk.flush()
`;
  }

  if (framework === "langchain") {
    return `from evals.tracing import TracingSdk, EvalsCallbackHandler

sdk = TracingSdk(
    base_url=__import__("os").environ.get("EVAL_BASE_URL", "${baseUrl}"),
    api_key=__import__("os").environ["EVAL_API_KEY"],
)
session = sdk.start_trace(
    "hello",
    project_id=__import__("os").environ.get("EVAL_PROJECT_ID", "${projectId}"),
    agent_version="dev",
    model_name="gpt-4o-mini",
)
handler = EvalsCallbackHandler(session=session)
# app.invoke(..., config={"callbacks": [handler]})
session.complete(output="done")
sdk.flush()
`;
  }

  if (framework === "openai-agents") {
    return `from evals.tracing import TracingSdk, instrument_openai_agents, run_with_session

sdk = TracingSdk(
    base_url=__import__("os").environ.get("EVAL_BASE_URL", "${baseUrl}"),
    api_key=__import__("os").environ["EVAL_API_KEY"],
)
session = sdk.start_trace(
    "hello",
    project_id=__import__("os").environ.get("EVAL_PROJECT_ID", "${projectId}"),
    agent_version="dev",
    model_name="gpt-4o-mini",
)
instrument_openai_agents(session=session)
# then Runner.run(...) inside run_with_session(session, ...)
session.complete(output="done")
sdk.flush()
`;
  }

  if (framework === "otel") {
    return `from evals.tracing import setup_evals_otel

setup_evals_otel(
    base_url="${baseUrl}",
    api_key=__import__("os").environ["EVAL_API_KEY"],
    project_id="${projectId}",
)
# Point OpenLLMetry / OpenInference / framework OTEL exporters at
# POST ${baseUrl}/v1/traces with Authorization: Bearer $EVAL_API_KEY
`;
  }

  return `from evals.tracing import TracingSdk

sdk = TracingSdk(
    base_url=__import__("os").environ.get("EVAL_BASE_URL", "${baseUrl}"),
    api_key=__import__("os").environ["EVAL_API_KEY"],
)
session = sdk.start_trace(
    "hello",
    project_id=__import__("os").environ.get("EVAL_PROJECT_ID", "${projectId}"),
    agent_version="dev",
    model_name="unknown",
)
session.complete(output={"ok": True})
sdk.flush()
`;
}
