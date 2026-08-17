"use client";

import { type FormEvent, useEffect, useMemo, useState } from "react";
import { UserPlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AuthApiError,
  addOrganizationMember,
  listOrganizationMembers,
  removeOrganizationMember,
  updateOrganizationMember,
  type Organization,
  type OrganizationMember,
} from "@/lib/api/auth";

type OrganizationMembersTabProps = {
  organization: Organization | null;
};

export function OrganizationMembersTab({ organization }: OrganizationMembersTabProps) {
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);

  const canManage = organization?.role === "admin";

  useEffect(() => {
    if (!organization) {
      setMembers([]);
      return;
    }

    let subscribed = true;
    setLoading(true);
    setError(null);

    listOrganizationMembers(organization.id)
      .then((result) => {
        if (subscribed) setMembers(result);
      })
      .catch((err) => {
        if (!subscribed) return;
        setError(err instanceof AuthApiError ? err.message : "Failed to load members.");
      })
      .finally(() => {
        if (subscribed) setLoading(false);
      });

    return () => {
      subscribed = false;
    };
  }, [organization]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return members;
    return members.filter(
      (member) =>
        member.email.toLowerCase().includes(query) || member.role.toLowerCase().includes(query),
    );
  }, [members, search]);

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organization || !email.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const member = await addOrganizationMember(organization.id, email.trim(), role);
      setMembers((current) => {
        const without = current.filter((item) => item.userId !== member.userId);
        return [...without, member];
      });
      setEmail("");
    } catch (err) {
      setError(err instanceof AuthApiError ? err.message : "Failed to add member.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRoleChange(member: OrganizationMember, nextRole: "member" | "admin") {
    if (!organization) return;
    setError(null);
    try {
      const saved = await updateOrganizationMember(organization.id, member.userId, nextRole);
      setMembers((current) =>
        current.map((item) => (item.userId === saved.userId ? saved : item)),
      );
    } catch (err) {
      setError(err instanceof AuthApiError ? err.message : "Failed to update role.");
    }
  }

  async function handleRemove(member: OrganizationMember) {
    if (!organization) return;
    setError(null);
    try {
      await removeOrganizationMember(organization.id, member.userId);
      setMembers((current) => current.filter((item) => item.userId !== member.userId));
    } catch (err) {
      setError(err instanceof AuthApiError ? err.message : "Failed to remove member.");
    }
  }

  if (!organization) {
    return <p className="text-sm text-gray-500">Select an organization to manage members.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search members"
          className="h-9 max-w-sm"
        />
        {canManage ? (
          <form onSubmit={handleInvite} className="flex flex-wrap items-center gap-2">
            <Input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="user@example.com"
              className="h-9 w-56"
              data-test="org-member-email"
            />
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as "member" | "admin")}
              className="h-9 rounded-md border border-gray-300 bg-white px-2 text-[13px]"
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
            <Button type="submit" size="sm" disabled={saving || email.trim().length === 0}>
              <UserPlus className="mr-1.5 h-3.5 w-3.5" />
              {saving ? "Adding…" : "Add member"}
            </Button>
          </form>
        ) : null}
      </div>

      {error ? <p className="text-[12.5px] text-red-600">{error}</p> : null}
      {loading ? <p className="text-sm text-gray-500">Loading members…</p> : null}

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <table className="w-full text-left text-[13px]">
          <thead className="border-b border-gray-200 text-[11px] uppercase tracking-[0.08em] text-gray-400">
            <tr>
              <th className="px-4 py-2.5 font-medium">Email</th>
              <th className="px-4 py-2.5 font-medium">Role</th>
              <th className="px-4 py-2.5 font-medium">Joined</th>
              {canManage ? <th className="px-4 py-2.5 font-medium"> </th> : null}
            </tr>
          </thead>
          <tbody>
            {filtered.map((member) => (
              <tr key={member.userId} className="border-b border-gray-100 last:border-0">
                <td className="px-4 py-2.5 text-gray-900">{member.email || member.userId}</td>
                <td className="px-4 py-2.5">
                  {canManage ? (
                    <select
                      value={member.role}
                      onChange={(event) =>
                        void handleRoleChange(member, event.target.value as "member" | "admin")
                      }
                      className="h-8 rounded-md border border-gray-300 bg-white px-2 text-[13px]"
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                    </select>
                  ) : (
                    <span className="capitalize text-gray-600">{member.role}</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-gray-500">
                  {new Date(member.createdAt).toLocaleDateString()}
                </td>
                {canManage ? (
                  <td className="px-4 py-2.5 text-right">
                    <Button type="button" variant="ghost" size="sm" onClick={() => void handleRemove(member)}>
                      Remove
                    </Button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && filtered.length === 0 ? (
          <p className="px-4 py-6 text-sm text-gray-500">No members yet.</p>
        ) : null}
      </div>
    </div>
  );
}
