import { ApiKeyStoreRequiresPostgresError, type ApiKeyStore, type CreatedApiKey } from "../infrastructure/persistence/api-key.store";
import type { EvalProjectOrgStore } from "../infrastructure/persistence/eval-project-org.store";
import type { OrganizationMemberStore } from "../infrastructure/persistence/organization-member.store";
import type { OrganizationStore } from "../infrastructure/persistence/organization.store";
import type { ProjectMemberStore } from "../infrastructure/persistence/project-member.store";
import { SessionStoreRequiresPostgresError, type SessionStore } from "../infrastructure/persistence/session.store";
import { UserStoreRequiresPostgresError, type UserStore } from "../infrastructure/persistence/user.store";
import {
  getAdminApiKey,
  getDashboardApiKey,
  isValidApiKey,
  resolveProjectFromApiKey,
} from "../infrastructure/persistence/project-scope";
import {
  organizationRoleAtLeast,
  type AddOrganizationMemberInput,
  type CreateOrganizationInput,
  type Organization,
  type OrganizationMemberWithUser,
  type OrganizationRole,
  type OrganizationWithRole,
  type UpdateOrganizationInput,
} from "../domain/organization";
import {
  roleAtLeast,
  type ApiKey,
  type AuthenticatedIdentity,
  type CreateApiKeyInput,
  type CreateUserInput,
  type LoginInput,
  type ProjectMember,
  type ProjectRole,
  type UpdateUserInput,
  type User,
} from "../domain/user";

export class InvalidCredentialsError extends Error {
  constructor() {
    super("Invalid email or password");
    this.name = "InvalidCredentialsError";
  }
}

export class AlreadyBootstrappedError extends Error {
  constructor() {
    super("An admin account already exists — bootstrap is only for first run");
    this.name = "AlreadyBootstrappedError";
  }
}

export class ForbiddenError extends Error {
  constructor(message = "You do not have permission to perform this action") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class UserNotFoundError extends Error {
  constructor(id: string) {
    super(`User ${id} was not found`);
    this.name = "UserNotFoundError";
  }
}

export class OrganizationNotFoundError extends Error {
  constructor(id: string) {
    super(`Organization ${id} was not found`);
    this.name = "OrganizationNotFoundError";
  }
}

export type SessionResult = {
  user: User;
  token: string;
  expiresAt: string;
};

export class AuthService {
  constructor(
    private readonly userStore: UserStore,
    private readonly sessionStore: SessionStore,
    private readonly apiKeyStore: ApiKeyStore,
    private readonly projectMemberStore: ProjectMemberStore,
    private readonly organizationStore: OrganizationStore,
    private readonly organizationMemberStore: OrganizationMemberStore,
    private readonly evalProjectOrgStore: EvalProjectOrgStore,
  ) {}

  async needsBootstrap(): Promise<boolean> {
    return !(await this.userStore.hasSiteAdmin());
  }

  // True only when the instance has never had ANY account created. Distinct
  // from needsBootstrap(): once ordinary signups exist, a new visitor must
  // never be defaulted into becoming site admin just because nobody has
  // claimed that role yet — that's what needsBootstrap() alone would imply.
  // The login page uses this to pick the right default form.
  async isFreshInstance(): Promise<boolean> {
    return (await this.userStore.count()) === 0;
  }

  // Creates the very first user as a site admin and logs them in. Only
  // callable while no site admin exists yet — this is the one auth
  // operation that intentionally requires no prior identity, so a fresh
  // local install has a way in. Deliberately gated on hasSiteAdmin, not on
  // "any user exists": a self-service sign-up (see signUp below) must not
  // burn this path before a real admin has ever been created.
  async bootstrapFirstAdmin(input: { email: string; password: string }): Promise<SessionResult> {
    if (!(await this.needsBootstrap())) throw new AlreadyBootstrappedError();
    const user = await this.userStore.create({ ...input, isSiteAdmin: true });
    const session = await this.sessionStore.create(user.id);
    return { user, token: session.token, expiresAt: session.expiresAt };
  }

  // Open self-registration — anyone can create an ordinary account. Always
  // non-admin, regardless of what the caller sends: turning a signup into a
  // site admin is a deliberate, separate action (bootstrap, or an existing
  // admin granting it via updateUser), never an accident of this endpoint.
  // Appropriate for this app's stated local/trusted-network deployment
  // model — it is not a gate meant to keep strangers out, since anyone who
  // can reach the instance already has that access via the API key model.
  async signUp(input: { email: string; password: string }): Promise<SessionResult> {
    const user = await this.userStore.create({ ...input, isSiteAdmin: false });
    const session = await this.sessionStore.create(user.id);
    return { user, token: session.token, expiresAt: session.expiresAt };
  }

  async login(input: LoginInput): Promise<SessionResult> {
    const user = await this.userStore.verifyCredentials(input.email, input.password);
    if (!user) throw new InvalidCredentialsError();
    const session = await this.sessionStore.create(user.id);
    return { user, token: session.token, expiresAt: session.expiresAt };
  }

  async logout(token: string): Promise<void> {
    await this.sessionStore.revoke(token);
  }

  // The caller's own profile, for a session-backed identity. Null for an
  // API-key identity (no user row behind it) — not admin-gated, since a
  // caller always may read their own record.
  async getSelf(identity: AuthenticatedIdentity): Promise<User | null> {
    return identity.userId ? this.userStore.findById(identity.userId) : null;
  }

  // DB-backed lookups (sessions, DB-issued API keys, user rows) throw
  // XxxRequiresPostgresError when DATABASE_URL isn't set — the app already
  // degrades to a JSON-file store in that mode. Every request would 500 on
  // this check otherwise, since it's on every route now. Treat "Postgres
  // not configured" as "this lookup path isn't available" (fall through to
  // the legacy env-var key check below), not as a request-ending failure.
  private async withoutPostgresRequirement<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      if (
        err instanceof SessionStoreRequiresPostgresError ||
        err instanceof ApiKeyStoreRequiresPostgresError ||
        err instanceof UserStoreRequiresPostgresError
      ) {
        return null;
      }
      throw err;
    }
  }

  async resolveIdentity(params: {
    sessionToken?: string;
    apiKey?: string;
  }): Promise<AuthenticatedIdentity | null> {
    if (params.sessionToken) {
      const userId = await this.withoutPostgresRequirement(() =>
        this.sessionStore.findUserIdByToken(params.sessionToken as string),
      );
      if (!userId) return null;
      const user = await this.withoutPostgresRequirement(() => this.userStore.findById(userId));
      if (!user) return null;
      return {
        userId: user.id,
        isSiteAdmin: user.isSiteAdmin,
        apiKeyId: null,
        apiKeyProjectId: null,
        apiKeyOrgId: null,
      };
    }
    if (params.apiKey) {
      const resolved = await this.withoutPostgresRequirement(() =>
        this.apiKeyStore.resolve(params.apiKey as string),
      );
      if (resolved) {
        return {
          userId: null,
          // Fully unrestricted (both scopes null) is the DB-backed
          // equivalent of DASHBOARD_API_KEY — full access, same as the
          // legacy branch below grants it. A project- or org-scoped key
          // stays admin-on-that-scope-only via effectiveProjectRole/
          // effectiveOrgRole, not site-wide — an org-scoped key must NOT
          // become isSiteAdmin, or it would bypass every other org's
          // scoping too, defeating the whole point of scoping it.
          isSiteAdmin: resolved.projectId === null && resolved.orgId === null,
          apiKeyId: resolved.id,
          apiKeyProjectId: resolved.projectId,
          apiKeyOrgId: resolved.orgId,
        };
      }
      // Fall back to the legacy env-var key model (DASHBOARD_API_KEY /
      // ADMIN_API_KEY / PROJECT_API_KEYS) so keys minted before the DB-backed
      // system — including the default "local-dev" key — keep working
      // everywhere a real identity is now required. "legacy" is a sentinel,
      // not a real api_keys.id — nothing looks it up by id. Legacy keys have
      // no concept of org scoping, only the pre-existing project mapping.
      if (isValidApiKey(params.apiKey)) {
        const isUnrestricted =
          params.apiKey === getDashboardApiKey() || params.apiKey === getAdminApiKey();
        return {
          userId: null,
          // Same isSiteAdmin/instance-operator doubling as above — this is
          // what keeps the legacy DASHBOARD_API_KEY ("local-dev") able to
          // create/manage projects across every organization with zero
          // config changes.
          isSiteAdmin: isUnrestricted,
          apiKeyId: "legacy",
          apiKeyProjectId: isUnrestricted ? null : resolveProjectFromApiKey(params.apiKey),
          apiKeyOrgId: null,
        };
      }
      return null;
    }
    return null;
  }

  // API keys carry no per-project role of their own beyond their scope
  // (project, org, or fully unrestricted) — a session's role comes from
  // actual project membership, org-admin status on the project's org, or
  // "admin everywhere" for a site admin.
  async effectiveProjectRole(
    identity: AuthenticatedIdentity,
    projectId: string,
  ): Promise<ProjectRole | null> {
    if (identity.isSiteAdmin) return "admin";
    if (identity.userId) {
      const direct = await this.projectMemberStore.findRole(projectId, identity.userId);
      if (direct) return direct;
      // An org-admin acts as admin on every project their org owns —
      // mirrors the isSiteAdmin bypass above, just scoped to one org
      // instead of the whole instance. There's no per-project invite flow
      // yet, so this is what makes "create an org" alone enough to manage
      // (and mint API keys for) the projects in it.
      const orgId = await this.evalProjectOrgStore.findOrgId(projectId);
      if (orgId) {
        const orgRole = await this.organizationMemberStore.findRole(orgId, identity.userId);
        if (orgRole === "admin") return "admin";
      }
      return null;
    }
    if (identity.apiKeyId) {
      if (identity.apiKeyProjectId !== null) {
        return identity.apiKeyProjectId === projectId ? "admin" : null;
      }
      if (identity.apiKeyOrgId !== null) {
        const orgId = await this.evalProjectOrgStore.findOrgId(projectId);
        return orgId === identity.apiKeyOrgId ? "admin" : null;
      }
      return null;
    }
    return null;
  }

  async requireProjectRole(
    identity: AuthenticatedIdentity,
    projectId: string,
    minRole: ProjectRole,
  ): Promise<void> {
    const role = await this.effectiveProjectRole(identity, projectId);
    if (!role || !roleAtLeast(role, minRole)) throw new ForbiddenError();
  }

  // The "list what I may see" counterpart to effectiveProjectRole (which
  // only ever gates one already-known project id). Listing endpoints for
  // resources that carry just a project_id — connectors, pipelines,
  // datasets, prompt-optimizations — need this to scope an unfiltered
  // SELECT * down to the caller's own projects instead of returning every
  // project's rows to every caller.
  //
  // Returns null to mean "unrestricted" (site admin, or a fully unrestricted
  // legacy/API key) — callers should skip filtering entirely in that case,
  // same as today's behavior for those identities. A concrete (possibly
  // empty) array means "restrict to exactly these project ids".
  async listAccessibleProjectIds(identity: AuthenticatedIdentity): Promise<string[] | null> {
    if (identity.isSiteAdmin) return null;

    if (identity.userId) {
      const [ownProjects, orgMemberships] = await Promise.all([
        this.projectMemberStore.listByUser(identity.userId),
        this.organizationMemberStore.listByUser(identity.userId),
      ]);
      const orgProjectIds = await this.evalProjectOrgStore.listProjectIdsByOrgIds(
        orgMemberships.map((m) => m.orgId),
      );
      return Array.from(new Set([...ownProjects.map((m) => m.projectId), ...orgProjectIds]));
    }

    if (identity.apiKeyId) {
      if (identity.apiKeyProjectId !== null) return [identity.apiKeyProjectId];
      if (identity.apiKeyOrgId !== null) {
        return this.evalProjectOrgStore.listProjectIdsByOrgIds([identity.apiKeyOrgId]);
      }
      return null; // fully unrestricted key
    }

    return [];
  }

  // ── Organizations ────────────────────────────────────────────────────

  // Creates an org and makes the caller its admin in one step — there is no
  // invite flow yet, so every org's first (and today, only) member is
  // always its creator.
  async createOrganization(
    input: CreateOrganizationInput,
    identity: AuthenticatedIdentity,
  ): Promise<Organization> {
    if (!identity.userId) throw new ForbiddenError("Only a signed-in user can create an organization");
    const org = await this.organizationStore.create(input);
    await this.organizationMemberStore.upsert(org.id, identity.userId, "admin");
    return org;
  }

  // API-key identities carry no personal org membership this round — only
  // a signed-in user (session identity) belongs to organizations.
  async listMyOrganizations(identity: AuthenticatedIdentity): Promise<OrganizationWithRole[]> {
    if (!identity.userId) return [];
    const memberships = await this.organizationMemberStore.listByUser(identity.userId);
    if (memberships.length === 0) return [];
    const orgs = await this.organizationStore.findByIds(memberships.map((m) => m.orgId));
    const roleByOrgId = new Map(memberships.map((m) => [m.orgId, m.role]));
    return orgs.map((org) => ({ ...org, role: roleByOrgId.get(org.id) as OrganizationRole }));
  }

  async effectiveOrgRole(
    identity: AuthenticatedIdentity,
    orgId: string,
  ): Promise<OrganizationRole | null> {
    if (identity.isSiteAdmin) return "admin";
    if (identity.userId) return this.organizationMemberStore.findRole(orgId, identity.userId);
    if (identity.apiKeyOrgId !== null) {
      return identity.apiKeyOrgId === orgId ? "admin" : null;
    }
    return null;
  }

  async requireOrgRole(
    identity: AuthenticatedIdentity,
    orgId: string,
    minRole: OrganizationRole,
  ): Promise<void> {
    const role = await this.effectiveOrgRole(identity, orgId);
    if (!role || !organizationRoleAtLeast(role, minRole)) throw new ForbiddenError();
  }

  async updateOrganization(
    orgId: string,
    input: UpdateOrganizationInput,
    identity: AuthenticatedIdentity,
  ): Promise<Organization> {
    await this.requireOrgRole(identity, orgId, "admin");
    const updated = await this.organizationStore.update(orgId, input);
    if (!updated) throw new OrganizationNotFoundError(orgId);
    return updated;
  }

  async listOrganizationMembers(
    orgId: string,
    identity: AuthenticatedIdentity,
  ): Promise<OrganizationMemberWithUser[]> {
    await this.requireOrgRole(identity, orgId, "member");
    const members = await this.organizationMemberStore.listByOrg(orgId);
    return Promise.all(
      members.map(async (member) => {
        const user = await this.userStore.findById(member.userId);
        return { ...member, email: user?.email ?? "" };
      }),
    );
  }

  async addOrganizationMember(
    orgId: string,
    input: AddOrganizationMemberInput,
    identity: AuthenticatedIdentity,
  ): Promise<OrganizationMemberWithUser> {
    await this.requireOrgRole(identity, orgId, "admin");
    const user = await this.userStore.findByEmail(input.email);
    if (!user) throw new UserNotFoundError(input.email);
    const member = await this.organizationMemberStore.upsert(orgId, user.id, input.role);
    return { ...member, email: user.email };
  }

  async updateOrganizationMember(
    orgId: string,
    userId: string,
    role: OrganizationRole,
    identity: AuthenticatedIdentity,
  ): Promise<OrganizationMemberWithUser> {
    await this.requireOrgRole(identity, orgId, "admin");
    await this.assertNotLastAdmin(orgId, userId, role === "admin" ? "keep" : "demote");
    const user = await this.userStore.findById(userId);
    if (!user) throw new UserNotFoundError(userId);
    const member = await this.organizationMemberStore.upsert(orgId, userId, role);
    return { ...member, email: user.email };
  }

  async removeOrganizationMember(
    orgId: string,
    userId: string,
    identity: AuthenticatedIdentity,
  ): Promise<void> {
    await this.requireOrgRole(identity, orgId, "admin");
    await this.assertNotLastAdmin(orgId, userId, "remove");
    await this.organizationMemberStore.remove(orgId, userId);
  }

  private async assertNotLastAdmin(
    orgId: string,
    userId: string,
    action: "keep" | "demote" | "remove",
  ): Promise<void> {
    if (action === "keep") return;
    const members = await this.organizationMemberStore.listByOrg(orgId);
    const admins = members.filter((member) => member.role === "admin");
    if (admins.length === 1 && admins[0]?.userId === userId) {
      throw new ForbiddenError("Cannot remove or demote the last organization admin");
    }
  }

  // ── User management (site admin only) ──────────────────────────────────

  async createUser(input: CreateUserInput, identity: AuthenticatedIdentity): Promise<User> {
    if (!identity.isSiteAdmin) throw new ForbiddenError();
    return this.userStore.create(input);
  }

  async listUsers(identity: AuthenticatedIdentity): Promise<User[]> {
    if (!identity.isSiteAdmin) throw new ForbiddenError();
    return this.userStore.list();
  }

  async updateUser(
    id: string,
    input: UpdateUserInput,
    identity: AuthenticatedIdentity,
  ): Promise<User> {
    if (!identity.isSiteAdmin && identity.userId !== id) throw new ForbiddenError();
    // Only a site admin may grant/revoke site-admin status.
    const patch = identity.isSiteAdmin ? input : { ...input, isSiteAdmin: undefined };
    const updated = await this.userStore.update(id, patch);
    if (!updated) throw new UserNotFoundError(id);
    return updated;
  }

  async deleteUser(id: string, identity: AuthenticatedIdentity): Promise<void> {
    if (!identity.isSiteAdmin) throw new ForbiddenError();
    await this.sessionStore.revokeAllForUser(id);
    await this.userStore.remove(id);
  }

  // ── API keys ─────────────────────────────────────────────────────────

  async createApiKey(
    input: CreateApiKeyInput,
    identity: AuthenticatedIdentity,
  ): Promise<CreatedApiKey> {
    if (input.projectId) {
      await this.requireProjectRole(identity, input.projectId, "admin");
    } else if (input.orgId) {
      // An org-scoped key acts as admin across every project the org
      // owns (see effectiveProjectRole) but nothing outside it — unlike a
      // fully unrestricted key below, this does not require site admin.
      await this.requireOrgRole(identity, input.orgId, "admin");
    } else if (!identity.isSiteAdmin) {
      // A fully unrestricted key is as powerful as the legacy
      // DASHBOARD_API_KEY — works across every org, not just the caller's
      // — only a site admin may mint one.
      throw new ForbiddenError();
    }
    return this.apiKeyStore.create({
      name: input.name,
      projectId: input.projectId ?? null,
      orgId: input.orgId ?? null,
      createdBy: identity.userId,
    });
  }

  async listApiKeys(
    identity: AuthenticatedIdentity,
    filter?: { projectId?: string; orgId?: string },
  ): Promise<ApiKey[]> {
    if (filter?.projectId) {
      await this.requireProjectRole(identity, filter.projectId, "admin");
    } else if (filter?.orgId) {
      await this.requireOrgRole(identity, filter.orgId, "admin");
    } else if (!identity.isSiteAdmin) {
      throw new ForbiddenError();
    }
    return this.apiKeyStore.list(filter);
  }

  async revokeApiKey(id: string, identity: AuthenticatedIdentity): Promise<void> {
    const key = await this.apiKeyStore.findById(id);
    if (!key) return;
    if (key.projectId) {
      await this.requireProjectRole(identity, key.projectId, "admin");
    } else if (key.orgId) {
      await this.requireOrgRole(identity, key.orgId, "admin");
    } else if (!identity.isSiteAdmin) {
      throw new ForbiddenError();
    }
    await this.apiKeyStore.revoke(id);
  }

  // ── Project membership ──────────────────────────────────────────────

  async addProjectMember(
    projectId: string,
    userId: string,
    role: ProjectRole,
    identity: AuthenticatedIdentity,
  ): Promise<ProjectMember> {
    await this.requireProjectRole(identity, projectId, "admin");
    return this.projectMemberStore.upsert(projectId, userId, role);
  }

  async removeProjectMember(
    projectId: string,
    userId: string,
    identity: AuthenticatedIdentity,
  ): Promise<void> {
    await this.requireProjectRole(identity, projectId, "admin");
    await this.projectMemberStore.remove(projectId, userId);
  }

  async listProjectMembers(
    projectId: string,
    identity: AuthenticatedIdentity,
  ): Promise<ProjectMember[]> {
    await this.requireProjectRole(identity, projectId, "viewer");
    return this.projectMemberStore.listByProject(projectId);
  }
}
