"use client";

import { useMemo, useState } from "react";

import { CopyableBlock } from "@/components/setup/CopyableBlock";
import { FrameworkIcon, LanguageIcon } from "@/components/setup/framework-icons";
import { SelectableCard } from "@/components/setup/SelectableCard";
import { WaitingForTracesChip } from "@/components/setup/WaitingForTracesChip";
import {
  FRAMEWORKS_BY_LANGUAGE,
  PACKAGE_MANAGERS,
  SETUP_LANGUAGES,
  type PackageManager,
  type SetupFramework,
  type SetupLanguage,
} from "@/lib/setup/catalog";
import { buildInstallCommand, buildIntegrationSnippet } from "@/lib/setup/codegen";
import { buildEvalEnv } from "@/lib/setup/snippets";
import { cn } from "@/lib/utils";

type ManualSetupScreenProps = {
  projectId: string;
  apiKey: string | null;
  baseUrl: string;
};

export function ManualSetupScreen({ projectId, apiKey, baseUrl }: ManualSetupScreenProps) {
  const [language, setLanguage] = useState<SetupLanguage>("typescript");
  const [framework, setFramework] = useState<SetupFramework>("sdk");
  const [packageManager, setPackageManager] = useState<PackageManager>("pnpm");

  const frameworks = FRAMEWORKS_BY_LANGUAGE[language];

  const install = useMemo(
    () => buildInstallCommand({ language, framework, packageManager, projectId, baseUrl }),
    [language, framework, packageManager, projectId, baseUrl],
  );
  const snippet = useMemo(
    () => buildIntegrationSnippet({ language, framework, packageManager, projectId, baseUrl }),
    [language, framework, packageManager, projectId, baseUrl],
  );
  const envBlock = useMemo(
    () =>
      buildEvalEnv({
        apiKey: apiKey ?? "<EVAL_API_KEY>",
        projectId,
        baseUrl,
      }),
    [apiKey, projectId, baseUrl],
  );

  return (
    <div className="mx-auto w-full max-w-5xl pb-24" data-test="setup-manual">
      <h1 className="text-xl font-semibold text-gray-950">Manual Setup</h1>
      <p className="mt-1 text-[13px] text-gray-500">
        Install the SDK, paste credentials, and send a first trace. We&apos;ll detect it here.
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-gray-500">
              Language
            </p>
            <div className="grid grid-cols-2 gap-2">
              {SETUP_LANGUAGES.map((item) => (
                <SelectableCard
                  key={item.id}
                  title={item.label}
                  icon={<LanguageIcon language={item.id} className="h-8 w-8" />}
                  plainIcon
                  selected={language === item.id}
                  onClick={() => {
                    setLanguage(item.id);
                    setFramework(FRAMEWORKS_BY_LANGUAGE[item.id][0]?.id ?? "sdk");
                  }}
                  testId={`setup-lang-${item.id}`}
                />
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-gray-500">
              Framework
            </p>
            <div className="grid grid-cols-2 gap-2">
              {frameworks.map((item) => (
                <SelectableCard
                  key={item.id}
                  title={item.label}
                  icon={<FrameworkIcon framework={item.id} className="h-8 w-8" />}
                  plainIcon
                  selected={framework === item.id}
                  onClick={() => setFramework(item.id)}
                  testId={`setup-framework-${item.id}`}
                />
              ))}
            </div>
            <p className="mt-2 text-[12px] text-gray-400">
              First-party adapters only. Vercel AI / Mastra / LlamaIndex / CrewAI → pick
              OpenTelemetry.
            </p>
          </div>

          <CopyableBlock label=".env" value={envBlock} testId="setup-manual-env" />
        </div>

        <div className="space-y-4">
          {language === "typescript" ? (
            <div>
              <div className="mb-2 flex flex-wrap gap-1">
                {PACKAGE_MANAGERS.map((manager) => (
                  <button
                    key={manager}
                    type="button"
                    onClick={() => setPackageManager(manager)}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-[12px] font-medium",
                      packageManager === manager
                        ? "bg-[#1F4B4A] text-white"
                        : "bg-gray-100 text-gray-600 hover:bg-gray-200",
                    )}
                    data-test={`setup-pm-${manager}`}
                  >
                    {manager}
                  </button>
                ))}
              </div>
              <CopyableBlock label="Install" value={`${install}\n`} testId="setup-manual-install" />
            </div>
          ) : (
            <CopyableBlock label="Install" value={`${install}\n`} testId="setup-manual-install" />
          )}

          <CopyableBlock
            label={snippet.filename}
            value={snippet.code}
            testId="setup-manual-snippet"
          />
        </div>
      </div>

      <WaitingForTracesChip projectId={projectId} />
    </div>
  );
}
