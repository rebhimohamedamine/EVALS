"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import { OrganizationMembersTab } from "@/components/configuration/OrganizationMembersTab";
import { OrganizationSettingsTab } from "@/components/configuration/OrganizationSettingsTab";
import { LLMJudgeIntegrations } from "@/components/integrations/LLMJudgeIntegrations";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { listMyOrganizations, type Organization } from "@/lib/api/auth";
import { fetchHomeProjects } from "@/lib/api/dashboard";
import { fetchLLMJudgeIntegrations, type LLMJudgeIntegration } from "@/lib/api/evaluation";
import type { Project } from "@/types/project";

const ACTIVE_ORG_STORAGE_KEY = "evals-active-org-id";

type Tab = "models" | "members" | "organization";

function parseTab(value: string | null): Tab {
  if (value === "members" || value === "organization") return value;
  return "models";
}

export function ConfigurationWorkspace() {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => parseTab(searchParams.get("tab")));
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [integrations, setIntegrations] = useState<LLMJudgeIntegration[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setTab(parseTab(searchParams.get("tab")));
  }, [searchParams]);

  useEffect(() => {
    let subscribed = true;

    async function load() {
      try {
        const [orgs, homeProjects, allIntegrations] = await Promise.all([
          listMyOrganizations(),
          fetchHomeProjects(),
          fetchLLMJudgeIntegrations(),
        ]);
        if (!subscribed) return;

        const stored = window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
        const orgId = orgs.find((org) => org.id === stored)?.id ?? orgs[0]?.id ?? null;
        setOrganizations(orgs);
        setActiveOrgId(orgId);
        setProjects(homeProjects);
        setIntegrations(allIntegrations);
        setReady(true);
      } catch (error) {
        if (!subscribed) return;
        setLoadError(error instanceof Error ? error.message : "Failed to load configuration.");
        setReady(true);
      }
    }

    void load();
    return () => {
      subscribed = false;
    };
  }, []);

  const activeOrg = organizations.find((org) => org.id === activeOrgId) ?? null;
  const defaultProjectId = projects[0]?.id ?? "";

  return (
    <div className="px-4 py-6 sm:px-6 lg:px-8">
      <h1 className="text-xl font-semibold text-gray-950">Configuration</h1>
      <p className="mt-1 text-sm text-gray-500">
        Organization models, members, and settings for {activeOrg?.name ?? "this organization"}.
      </p>

      {loadError ? (
        <article className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {loadError}
        </article>
      ) : null}

      <Tabs
        className="mt-6"
        value={tab}
        onValueChange={(value) => {
          const next = parseTab(value);
          setTab(next);
          const url = new URL(window.location.href);
          url.searchParams.set("tab", next);
          window.history.replaceState(null, "", url.toString());
        }}
      >
        <TabsList>
          <TabsTrigger value="models">Models</TabsTrigger>
          <TabsTrigger value="members">Members</TabsTrigger>
          <TabsTrigger value="organization">Organization</TabsTrigger>
        </TabsList>

        <TabsContent value="models" className="pt-5">
          {!ready ? (
            <p className="text-sm text-gray-500">Loading models…</p>
          ) : defaultProjectId ? (
            <LLMJudgeIntegrations
              projectId={defaultProjectId}
              initialIntegrations={integrations}
            />
          ) : (
            <p className="text-sm text-gray-500">
              Create a project first, then configure the models this organization uses for judging
              and evaluation.
            </p>
          )}
        </TabsContent>

        <TabsContent value="members" className="pt-5">
          <OrganizationMembersTab organization={activeOrg} />
        </TabsContent>

        <TabsContent value="organization" className="pt-5">
          <OrganizationSettingsTab
            key={activeOrg?.id ?? "none"}
            organization={activeOrg}
            onOrganizationUpdated={(updated) => {
              setOrganizations((current) =>
                current.map((org) => (org.id === updated.id ? updated : org)),
              );
            }}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
