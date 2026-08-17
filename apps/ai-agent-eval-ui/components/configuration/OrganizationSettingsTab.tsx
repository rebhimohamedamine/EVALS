"use client";

import { type FormEvent, useState } from "react";

import { ApiKeysSettings } from "@/components/settings/ApiKeysSettings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionCard } from "@/components/ui/SectionCard";
import {
  AuthApiError,
  updateOrganization,
  type Organization,
} from "@/lib/api/auth";

type OrganizationSettingsTabProps = {
  organization: Organization | null;
  onOrganizationUpdated: (organization: Organization) => void;
};

export function OrganizationSettingsTab({
  organization,
  onOrganizationUpdated,
}: OrganizationSettingsTabProps) {
  const [name, setName] = useState(organization?.name ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const canManage = organization?.role === "admin";

  async function handleRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organization || !name.trim() || saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await updateOrganization(organization.id, name.trim());
      onOrganizationUpdated({ ...updated, role: organization.role });
      setSaved(true);
    } catch (err) {
      setError(err instanceof AuthApiError ? err.message : "Failed to update organization.");
    } finally {
      setSaving(false);
    }
  }

  if (!organization) {
    return <p className="text-sm text-gray-500">Select an organization to edit its settings.</p>;
  }

  return (
    <div className="max-w-2xl space-y-6">
      <SectionCard title="Organization" description="Name and identity for this organization.">
        <form onSubmit={handleRename} className="space-y-3">
          <label className="block text-[12.5px] font-medium text-gray-500">Name</label>
          <div className="flex flex-wrap gap-2">
            <Input
              value={name}
              disabled={!canManage || saving}
              onChange={(event) => {
                setName(event.target.value);
                setSaved(false);
              }}
              className="h-9 max-w-sm"
              data-test="org-name"
            />
            {canManage ? (
              <Button type="submit" size="sm" disabled={saving || name.trim().length === 0}>
                {saving ? "Saving…" : "Save"}
              </Button>
            ) : null}
          </div>
          {error ? <p className="text-[12.5px] text-red-600">{error}</p> : null}
          {saved ? <p className="text-[12.5px] text-emerald-700">Saved.</p> : null}
        </form>
      </SectionCard>

      <ApiKeysSettings embedded />
    </div>
  );
}
