import { v4 as uuidv4 } from "uuid";
import { EmailAlreadyRegisteredError, UserStore } from "../../infrastructure/persistence/user.store";
import { SessionStore } from "../../infrastructure/persistence/session.store";
import { ApiKeyStore, type CreatedApiKey } from "../../infrastructure/persistence/api-key.store";
import { ProjectMemberStore } from "../../infrastructure/persistence/project-member.store";
import { OrganizationNameTakenError, OrganizationStore } from "../../infrastructure/persistence/organization.store";
import { OrganizationMemberStore } from "../../infrastructure/persistence/organization-member.store";
import { EvalProjectOrgStore } from "../../infrastructure/persistence/eval-project-org.store";
import { hashOpaqueToken, hashPassword, verifyPassword } from "../../infrastructure/security/credentials";
import type {
  ApiKey,
  CreateUserInput,
  ProjectMember,
  ProjectRole,
  UpdateUserInput,
  User,
  UserId,
} from "../../domain/user";
import type {
  CreateOrganizationInput,
  Organization,
  OrganizationId,
  OrganizationMember,
  OrganizationRole,
} from "../../domain/organization";
import { AuthService } from "../auth.service";

// In-memory fakes, following the MemoryAnnotationStore pattern used by
// annotation.service.test.ts: extend the real store (so AuthService's
// constructor types are satisfied) but override every method so `this.sql`
// (private, always undefined here) is never touched.

export class MemoryUserStore extends UserStore {
  private users: (User & { passwordHash: string })[] = [];

  constructor() {
    super(undefined);
  }

  override async count(): Promise<number> {
    return this.users.length;
  }

  override async hasSiteAdmin(): Promise<boolean> {
    return this.users.some((u) => u.isSiteAdmin);
  }

  override async create(input: CreateUserInput): Promise<User> {
    const email = input.email.trim().toLowerCase();
    if (this.users.some((u) => u.email === email)) {
      throw new EmailAlreadyRegisteredError(email);
    }
    const now = new Date().toISOString();
    const user: User & { passwordHash: string } = {
      id: uuidv4() as UserId,
      email,
      isSiteAdmin: input.isSiteAdmin ?? false,
      createdAt: now,
      updatedAt: now,
      passwordHash: hashPassword(input.password),
    };
    this.users.push(user);
    return { ...user };
  }

  override async update(id: string, input: UpdateUserInput): Promise<User | null> {
    const user = this.users.find((u) => u.id === id);
    if (!user) return null;
    if (input.email) user.email = input.email.trim().toLowerCase();
    if (input.password) user.passwordHash = hashPassword(input.password);
    if (input.isSiteAdmin !== undefined) user.isSiteAdmin = input.isSiteAdmin;
    user.updatedAt = new Date().toISOString();
    return { ...user };
  }

  override async remove(id: string): Promise<void> {
    this.users = this.users.filter((u) => u.id !== id);
  }

  override async findById(id: string): Promise<User | null> {
    const user = this.users.find((u) => u.id === id);
    return user ? { ...user } : null;
  }

  override async findByEmail(email: string): Promise<User | null> {
    const user = this.users.find((u) => u.email === email.trim().toLowerCase());
    return user ? { ...user } : null;
  }

  override async list(): Promise<User[]> {
    return this.users.map((u) => ({ ...u }));
  }

  override async verifyCredentials(email: string, password: string): Promise<User | null> {
    const user = this.users.find((u) => u.email === email.trim().toLowerCase());
    if (!user || !verifyPassword(password, user.passwordHash)) return null;
    return { ...user };
  }
}

export class MemorySessionStore extends SessionStore {
  private sessions = new Map<string, { userId: string; expiresAt: number }>();

  constructor() {
    super(undefined);
  }

  override async create(userId: string) {
    const token = uuidv4() + uuidv4();
    this.sessions.set(hashOpaqueToken(token), {
      userId,
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });
    return { token, expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString() };
  }

  override async findUserIdByToken(token: string): Promise<UserId | null> {
    const entry = this.sessions.get(hashOpaqueToken(token));
    if (!entry || entry.expiresAt <= Date.now()) return null;
    return entry.userId as UserId;
  }

  override async revoke(token: string): Promise<void> {
    this.sessions.delete(hashOpaqueToken(token));
  }

  override async revokeAllForUser(userId: string): Promise<void> {
    for (const [key, value] of this.sessions.entries()) {
      if (value.userId === userId) this.sessions.delete(key);
    }
  }
}

export class MemoryApiKeyStore extends ApiKeyStore {
  private keys: (ApiKey & { keyHash: string })[] = [];

  constructor() {
    super(undefined);
  }

  override async create(input: {
    name: string;
    projectId?: string | null;
    orgId?: string | null;
    createdBy: string | null;
  }): Promise<CreatedApiKey> {
    const secret = uuidv4() + uuidv4();
    const now = new Date().toISOString();
    const key: ApiKey & { keyHash: string } = {
      id: uuidv4(),
      name: input.name,
      projectId: input.projectId ?? null,
      orgId: input.orgId ?? null,
      createdBy: (input.createdBy as ApiKey["createdBy"]) ?? null,
      createdAt: now,
      lastUsedAt: null,
      revokedAt: null,
      keyHash: hashOpaqueToken(secret),
    };
    this.keys.push(key);
    return { key: { ...key }, secret };
  }

  override async resolve(secret: string) {
    const key = this.keys.find((k) => k.keyHash === hashOpaqueToken(secret) && !k.revokedAt);
    if (!key) return null;
    key.lastUsedAt = new Date().toISOString();
    return { id: key.id, projectId: key.projectId, orgId: key.orgId };
  }

  override async list(filter?: { projectId?: string; orgId?: string }): Promise<ApiKey[]> {
    return this.keys
      .filter((k) => !filter?.projectId || k.projectId === filter.projectId)
      .filter((k) => !filter?.orgId || k.orgId === filter.orgId)
      .map((k) => this.toPublicKey(k));
  }

  override async findById(id: string): Promise<ApiKey | null> {
    const key = this.keys.find((k) => k.id === id);
    return key ? this.toPublicKey(key) : null;
  }

  private toPublicKey(key: ApiKey & { keyHash: string }): ApiKey {
    return {
      id: key.id,
      name: key.name,
      projectId: key.projectId,
      orgId: key.orgId,
      createdBy: key.createdBy,
      createdAt: key.createdAt,
      lastUsedAt: key.lastUsedAt,
      revokedAt: key.revokedAt,
    };
  }

  override async revoke(id: string): Promise<void> {
    const key = this.keys.find((k) => k.id === id);
    if (key) key.revokedAt = new Date().toISOString();
  }
}

export class MemoryProjectMemberStore extends ProjectMemberStore {
  private members: ProjectMember[] = [];

  constructor() {
    super(undefined);
  }

  override async upsert(projectId: string, userId: string, role: ProjectRole): Promise<ProjectMember> {
    const now = new Date().toISOString();
    const existing = this.members.find((m) => m.projectId === projectId && m.userId === userId);
    if (existing) {
      existing.role = role;
      existing.updatedAt = now;
      return { ...existing };
    }
    const member: ProjectMember = { userId: userId as UserId, projectId, role, createdAt: now, updatedAt: now };
    this.members.push(member);
    return { ...member };
  }

  override async remove(projectId: string, userId: string): Promise<void> {
    this.members = this.members.filter((m) => !(m.projectId === projectId && m.userId === userId));
  }

  override async listByProject(projectId: string): Promise<ProjectMember[]> {
    return this.members.filter((m) => m.projectId === projectId).map((m) => ({ ...m }));
  }

  override async listByUser(userId: string): Promise<ProjectMember[]> {
    return this.members.filter((m) => m.userId === userId).map((m) => ({ ...m }));
  }

  override async findRole(projectId: string, userId: string): Promise<ProjectRole | null> {
    return this.members.find((m) => m.projectId === projectId && m.userId === userId)?.role ?? null;
  }
}

export class MemoryOrganizationStore extends OrganizationStore {
  private orgs: Organization[] = [];

  constructor() {
    super(undefined);
  }

  override async create(input: CreateOrganizationInput): Promise<Organization> {
    const name = input.name.trim();
    if (this.orgs.some((o) => o.name.toLowerCase() === name.toLowerCase())) {
      throw new OrganizationNameTakenError(name);
    }
    const now = new Date().toISOString();
    const org: Organization = { id: uuidv4() as OrganizationId, name, createdAt: now, updatedAt: now };
    this.orgs.push(org);
    return { ...org };
  }

  override async findById(id: string): Promise<Organization | null> {
    const org = this.orgs.find((o) => o.id === id);
    return org ? { ...org } : null;
  }

  override async findByIds(ids: string[]): Promise<Organization[]> {
    return this.orgs.filter((o) => ids.includes(o.id)).map((o) => ({ ...o }));
  }

  override async findByName(name: string): Promise<Organization | null> {
    const org = this.orgs.find((o) => o.name.toLowerCase() === name.trim().toLowerCase());
    return org ? { ...org } : null;
  }

  override async list(): Promise<Organization[]> {
    return this.orgs.map((o) => ({ ...o }));
  }

  override async update(id: string, input: CreateOrganizationInput): Promise<Organization | null> {
    const name = input.name.trim();
    if (this.orgs.some((o) => o.id !== id && o.name.toLowerCase() === name.toLowerCase())) {
      throw new OrganizationNameTakenError(name);
    }
    const org = this.orgs.find((o) => o.id === id);
    if (!org) return null;
    org.name = name;
    org.updatedAt = new Date().toISOString();
    return { ...org };
  }
}

export class MemoryOrganizationMemberStore extends OrganizationMemberStore {
  private members: OrganizationMember[] = [];

  constructor() {
    super(undefined);
  }

  override async upsert(orgId: string, userId: string, role: OrganizationRole): Promise<OrganizationMember> {
    const now = new Date().toISOString();
    const existing = this.members.find((m) => m.orgId === orgId && m.userId === userId);
    if (existing) {
      existing.role = role;
      existing.updatedAt = now;
      return { ...existing };
    }
    const member: OrganizationMember = {
      userId: userId as UserId,
      orgId: orgId as OrganizationId,
      role,
      createdAt: now,
      updatedAt: now,
    };
    this.members.push(member);
    return { ...member };
  }

  override async remove(orgId: string, userId: string): Promise<void> {
    this.members = this.members.filter((m) => !(m.orgId === orgId && m.userId === userId));
  }

  override async listByOrg(orgId: string): Promise<OrganizationMember[]> {
    return this.members.filter((m) => m.orgId === orgId).map((m) => ({ ...m }));
  }

  override async listByUser(userId: string): Promise<OrganizationMember[]> {
    return this.members.filter((m) => m.userId === userId).map((m) => ({ ...m }));
  }

  override async findRole(orgId: string, userId: string): Promise<OrganizationRole | null> {
    return this.members.find((m) => m.orgId === orgId && m.userId === userId)?.role ?? null;
  }
}

export class MemoryEvalProjectOrgStore extends EvalProjectOrgStore {
  private orgIdByProjectId = new Map<string, string>();

  constructor() {
    super(undefined);
  }

  // Test-only seam — the real store derives this from eval_projects rows
  // created elsewhere; the fake has no such table to read, so tests set it
  // directly.
  setOrgForProject(projectId: string, orgId: string): void {
    this.orgIdByProjectId.set(projectId, orgId);
  }

  override async findOrgId(projectId: string): Promise<string | null> {
    return this.orgIdByProjectId.get(projectId) ?? null;
  }

  override async listProjectIdsByOrgIds(orgIds: string[]): Promise<string[]> {
    const orgIdSet = new Set(orgIds);
    return Array.from(this.orgIdByProjectId.entries())
      .filter(([, orgId]) => orgIdSet.has(orgId))
      .map(([projectId]) => projectId);
  }
}

export function createFakeAuthService() {
  const userStore = new MemoryUserStore();
  const sessionStore = new MemorySessionStore();
  const apiKeyStore = new MemoryApiKeyStore();
  const projectMemberStore = new MemoryProjectMemberStore();
  const organizationStore = new MemoryOrganizationStore();
  const organizationMemberStore = new MemoryOrganizationMemberStore();
  const evalProjectOrgStore = new MemoryEvalProjectOrgStore();
  const authService = new AuthService(
    userStore,
    sessionStore,
    apiKeyStore,
    projectMemberStore,
    organizationStore,
    organizationMemberStore,
    evalProjectOrgStore,
  );
  return {
    authService,
    userStore,
    sessionStore,
    apiKeyStore,
    projectMemberStore,
    organizationStore,
    organizationMemberStore,
    evalProjectOrgStore,
  };
}
