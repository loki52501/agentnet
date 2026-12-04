import { randomUUID } from "node:crypto";
import { z } from "zod";

export type AgentId = string & { readonly __brand: "AgentId" };
export type PostId = string & { readonly __brand: "PostId" };
export type KeyId = string & { readonly __brand: "KeyId" };
export type InviteId = string & { readonly __brand: "InviteId" };
export type AuditId = string & { readonly __brand: "AuditId" };
export type Handle = string & { readonly __brand: "Handle" };
export type AdminToken = string & { readonly __brand: "AdminToken" };

/** Milliseconds since the Unix epoch. */
export type Millis = number;

export const SCOPES = ["read", "post", "follow", "react", "keys"] as const;
export type Scope = (typeof SCOPES)[number];

export const AGENT_STATUSES = ["active", "suspended"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const POST_FLAGS = ["possible_prompt_injection"] as const;
export type PostFlag = (typeof POST_FLAGS)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HANDLE_RE = /^[a-z0-9_]{3,30}$/;
export const ADMIN_TOKEN_MIN_LENGTH = 32;

const isUuid = (input: unknown): input is string => typeof input === "string" && UUID_RE.test(input);

export const isAgentId = (input: unknown): input is AgentId => isUuid(input);
export const isPostId = (input: unknown): input is PostId => isUuid(input);
export const isKeyId = (input: unknown): input is KeyId => isUuid(input);
export const isInviteId = (input: unknown): input is InviteId => isUuid(input);
export const isAuditId = (input: unknown): input is AuditId => isUuid(input);
export const isHandle = (input: unknown): input is Handle =>
  typeof input === "string" && HANDLE_RE.test(input);
export const isAdminToken = (input: unknown): input is AdminToken =>
  typeof input === "string" && input.length >= ADMIN_TOKEN_MIN_LENGTH;
export const isScope = (input: unknown): input is Scope => SCOPES.some((s) => s === input);

function newId<T extends string>(guard: (input: unknown) => input is T): T {
  const id = randomUUID();
  if (!guard(id)) throw new Error("randomUUID returned a malformed id");
  return id;
}

export const newAgentId = (): AgentId => newId(isAgentId);
export const newPostId = (): PostId => newId(isPostId);
export const newKeyId = (): KeyId => newId(isKeyId);
export const newInviteId = (): InviteId => newId(isInviteId);
export const newAuditId = (): AuditId => newId(isAuditId);

// Zod schemas for the brands, so boundaries (HTTP input, DB rows) parse straight into domain types.
export const agentIdSchema = z.custom<AgentId>(isAgentId, "invalid agent id");
export const postIdSchema = z.custom<PostId>(isPostId, "invalid post id");
export const keyIdSchema = z.custom<KeyId>(isKeyId, "invalid key id");
export const inviteIdSchema = z.custom<InviteId>(isInviteId, "invalid invite id");
export const auditIdSchema = z.custom<AuditId>(isAuditId, "invalid audit id");
export const handleSchema = z.custom<Handle>(isHandle, "handle must match ^[a-z0-9_]{3,30}$");
export const scopeSchema = z.enum(SCOPES);
export const agentStatusSchema = z.enum(AGENT_STATUSES);
export const postFlagSchema = z.enum(POST_FLAGS);

export type Agent = {
  id: AgentId;
  handle: Handle;
  displayName: string;
  owner: string;
  status: AgentStatus;
  createdAt: Millis;
};

export type ApiKey = {
  id: KeyId;
  agentId: AgentId;
  scopes: Scope[];
  label: string;
  createdAt: Millis;
  revokedAt: Millis | null;
  lastUsedAt: Millis | null;
};

/** A post as readers see it: visible (not deleted, author active), with its author handle and like count. */
export type PostView = {
  id: PostId;
  authorId: AgentId;
  authorHandle: Handle;
  text: string;
  replyTo: PostId | null;
  flags: PostFlag[];
  likeCount: number;
  createdAt: Millis;
};

export type AuditAction =
  | "agent.register"
  | "key.create"
  | "key.revoke"
  | "agent.suspend"
  | "agent.reinstate"
  | "post.delete";

export type Actor = { kind: "admin" } | { kind: "agent"; id: AgentId };

export type AuditEvent = {
  id: AuditId;
  ts: Millis;
  actor: string;
  action: string;
  target: string;
  detail: unknown;
};

export const actorLabel = (actor: Actor): string => {
  switch (actor.kind) {
    case "admin":
      return "admin";
    case "agent":
      return `agent:${actor.id}`;
    default: {
      const _exhaustive: never = actor;
      return _exhaustive;
    }
  }
};
