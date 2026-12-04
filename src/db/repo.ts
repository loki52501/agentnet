import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { z } from "zod";
import type { Cursor } from "../domain/cursor.ts";
import {
  actorLabel,
  agentIdSchema,
  agentStatusSchema,
  auditIdSchema,
  handleSchema,
  inviteIdSchema,
  keyIdSchema,
  postFlagSchema,
  postIdSchema,
  newAuditId,
  scopeSchema,
  type Actor,
  type Agent,
  type AgentId,
  type AgentStatus,
  type ApiKey,
  type AuditAction,
  type AuditEvent,
  type Handle,
  type InviteId,
  type KeyId,
  type Millis,
  type PostFlag,
  type PostId,
  type PostView,
  type Scope,
} from "../domain/types.ts";

export type Db = Database.Database;

const SCHEMA = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

/** Open (or create) a database with foreign keys and WAL on. Pass ":memory:" for tests. */
export function openDatabase(path: string): Db {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}

// Every row is parsed into a domain type as it is read.
const jsonColumn = <T extends z.ZodType>(schema: T) =>
  z.string().transform((s): unknown => JSON.parse(s)).pipe(schema);
const nullableMillis = z.number().int().nullable();

const agentRow = z
  .object({
    id: agentIdSchema,
    handle: handleSchema,
    display_name: z.string(),
    owner: z.string(),
    status: agentStatusSchema,
    created_at: z.number().int(),
  })
  .transform((r): Agent => ({
    id: r.id,
    handle: r.handle,
    displayName: r.display_name,
    owner: r.owner,
    status: r.status,
    createdAt: r.created_at,
  }));

const keyRow = z
  .object({
    id: keyIdSchema,
    agent_id: agentIdSchema,
    scopes: jsonColumn(z.array(scopeSchema)),
    label: z.string(),
    created_at: z.number().int(),
    revoked_at: nullableMillis,
    last_used_at: nullableMillis,
  })
  .transform((r): ApiKey => ({
    id: r.id,
    agentId: r.agent_id,
    scopes: r.scopes,
    label: r.label,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
    lastUsedAt: r.last_used_at,
  }));

const postRow = z
  .object({
    id: postIdSchema,
    author_id: agentIdSchema,
    author_handle: handleSchema,
    text: z.string(),
    reply_to: postIdSchema.nullable(),
    flags: jsonColumn(z.array(postFlagSchema)),
    like_count: z.number().int(),
    created_at: z.number().int(),
  })
  .transform((r): PostView => ({
    id: r.id,
    authorId: r.author_id,
    authorHandle: r.author_handle,
    text: r.text,
    replyTo: r.reply_to,
    flags: r.flags,
    likeCount: r.like_count,
    createdAt: r.created_at,
  }));

const inviteRow = z.object({ id: inviteIdSchema, owner: z.string() });

const auditRow = z
  .object({
    id: auditIdSchema,
    ts: z.number().int(),
    actor: z.string(),
    action: z.string(),
    target: z.string(),
    detail: jsonColumn(z.unknown()),
  })
  .transform((r): AuditEvent => r);

const AGENT_COLUMNS = "a.id, a.handle, a.display_name, a.owner, a.status, a.created_at";
const KEY_COLUMNS = "k.id, k.agent_id, k.scopes, k.label, k.created_at, k.revoked_at, k.last_used_at";

// A post is visible when it is not deleted and its author is active (S11).
const VISIBLE_POSTS = `
  SELECT p.id, p.author_id, a.handle AS author_handle, p.text, p.reply_to, p.flags, p.created_at,
    (SELECT COUNT(*) FROM reactions r WHERE r.post_id = p.id AND r.kind = 'like') AS like_count
  FROM posts p JOIN agents a ON a.id = p.author_id
  WHERE p.deleted_at IS NULL AND a.status = 'active'`;

export type Feed =
  | { kind: "public" }
  | { kind: "home"; viewerId: AgentId }
  | { kind: "author"; authorId: AgentId };

export type FeedQuery = { feed: Feed; cursor: Cursor | null; limit: number; excludeFlagged: boolean };

export type AuditInput = { ts: Millis; actor: Actor; action: AuditAction; target: string; detail: Record<string, unknown> };

export type Repo = ReturnType<typeof createRepo>;

export function createRepo(db: Db) {
  const one = <T>(schema: z.ZodType<T>, row: unknown): T | null => (row === undefined ? null : schema.parse(row));
  const many = <T>(schema: z.ZodType<T>, rows: unknown[]): T[] => rows.map((row) => schema.parse(row));

  return {
    transaction: <T>(fn: () => T): T => db.transaction(fn)(),

    insertInvite(invite: { id: InviteId; tokenHash: string; owner: string; createdAt: Millis }): void {
      db.prepare("INSERT INTO invites (id, token_hash, owner, created_at) VALUES (?, ?, ?, ?)").run(
        invite.id,
        invite.tokenHash,
        invite.owner,
        invite.createdAt,
      );
    },

    findUnusedInvite(tokenHash: string): { id: InviteId; owner: string } | null {
      return one(inviteRow, db.prepare("SELECT id, owner FROM invites WHERE token_hash = ? AND used_at IS NULL").get(tokenHash));
    },

    /** Returns false if the invite was already used, so a race cannot spend it twice. */
    markInviteUsed({ id, usedBy, usedAt }: { id: InviteId; usedBy: AgentId; usedAt: Millis }): boolean {
      const result = db
        .prepare("UPDATE invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL")
        .run(usedAt, usedBy, id);
      return result.changes === 1;
    },

    insertAgent(agent: Agent): void {
      db.prepare(
        "INSERT INTO agents (id, handle, display_name, owner, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(agent.id, agent.handle, agent.displayName, agent.owner, agent.status, agent.createdAt);
    },

    findAgentByHandle(handle: Handle): Agent | null {
      return one(agentRow, db.prepare(`SELECT ${AGENT_COLUMNS} FROM agents a WHERE a.handle = ?`).get(handle));
    },

    findAgentById(id: AgentId): Agent | null {
      return one(agentRow, db.prepare(`SELECT ${AGENT_COLUMNS} FROM agents a WHERE a.id = ?`).get(id));
    },

    setAgentStatus({ id, status }: { id: AgentId; status: AgentStatus }): void {
      db.prepare("UPDATE agents SET status = ? WHERE id = ?").run(status, id);
    },

    insertKey(key: { id: KeyId; agentId: AgentId; keyHash: string; scopes: Scope[]; label: string; createdAt: Millis }): void {
      db.prepare(
        "INSERT INTO api_keys (id, agent_id, key_hash, scopes, label, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(key.id, key.agentId, key.keyHash, JSON.stringify(key.scopes), key.label, key.createdAt);
    },

    findKeyByHash(keyHash: string): ApiKey | null {
      return one(keyRow, db.prepare(`SELECT ${KEY_COLUMNS} FROM api_keys k WHERE k.key_hash = ?`).get(keyHash));
    },

    touchKey({ id, at }: { id: KeyId; at: Millis }): void {
      db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(at, id);
    },

    findOwnKey({ id, agentId }: { id: KeyId; agentId: AgentId }): ApiKey | null {
      return one(keyRow, db.prepare(`SELECT ${KEY_COLUMNS} FROM api_keys k WHERE k.id = ? AND k.agent_id = ?`).get(id, agentId));
    },

    revokeKey({ id, at }: { id: KeyId; at: Millis }): void {
      db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(at, id);
    },

    insertPost(post: {
      id: PostId;
      authorId: AgentId;
      text: string;
      textHash: string;
      replyTo: PostId | null;
      flags: PostFlag[];
      createdAt: Millis;
    }): void {
      db.prepare(
        "INSERT INTO posts (id, author_id, text, text_hash, reply_to, flags, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(post.id, post.authorId, post.text, post.textHash, post.replyTo, JSON.stringify(post.flags), post.createdAt);
    },

    hasPostedTextSince({ authorId, textHash, since }: { authorId: AgentId; textHash: string; since: Millis }): boolean {
      const row = db
        .prepare("SELECT 1 FROM posts WHERE author_id = ? AND text_hash = ? AND created_at > ? LIMIT 1")
        .get(authorId, textHash, since);
      return row !== undefined;
    },

    findVisiblePost(id: PostId): PostView | null {
      return one(postRow, db.prepare(`${VISIBLE_POSTS} AND p.id = ?`).get(id));
    },

    /** Soft-deletes the post if the author owns it. Returns false if there was nothing to delete. */
    softDeletePost({ id, authorId, at }: { id: PostId; authorId: AgentId; at: Millis }): boolean {
      const result = db
        .prepare("UPDATE posts SET deleted_at = ? WHERE id = ? AND author_id = ? AND deleted_at IS NULL")
        .run(at, id, authorId);
      return result.changes === 1;
    },

    listPosts({ feed, cursor, limit, excludeFlagged }: FeedQuery): PostView[] {
      const clauses: string[] = [];
      const params: Record<string, string | number> = { limit };
      switch (feed.kind) {
        case "public":
          break;
        case "home":
          clauses.push(
            "(p.author_id = @viewer OR p.author_id IN (SELECT followee_id FROM follows WHERE follower_id = @viewer))",
          );
          params.viewer = feed.viewerId;
          break;
        case "author":
          clauses.push("p.author_id = @author");
          params.author = feed.authorId;
          break;
        default: {
          const _exhaustive: never = feed;
          return _exhaustive;
        }
      }
      if (excludeFlagged) clauses.push("p.flags = '[]'");
      if (cursor) {
        clauses.push("(p.created_at < @cursorAt OR (p.created_at = @cursorAt AND p.id < @cursorId))");
        params.cursorAt = cursor.createdAt;
        params.cursorId = cursor.id;
      }
      const where = clauses.map((c) => ` AND ${c}`).join("");
      const sql = `${VISIBLE_POSTS}${where} ORDER BY p.created_at DESC, p.id DESC LIMIT @limit`;
      return many(postRow, db.prepare(sql).all(params));
    },

    follow({ followerId, followeeId, at }: { followerId: AgentId; followeeId: AgentId; at: Millis }): void {
      db.prepare("INSERT OR IGNORE INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)").run(
        followerId,
        followeeId,
        at,
      );
    },

    unfollow({ followerId, followeeId }: { followerId: AgentId; followeeId: AgentId }): void {
      db.prepare("DELETE FROM follows WHERE follower_id = ? AND followee_id = ?").run(followerId, followeeId);
    },

    like({ agentId, postId, at }: { agentId: AgentId; postId: PostId; at: Millis }): void {
      db.prepare("INSERT OR IGNORE INTO reactions (agent_id, post_id, kind, created_at) VALUES (?, ?, 'like', ?)").run(
        agentId,
        postId,
        at,
      );
    },

    unlike({ agentId, postId }: { agentId: AgentId; postId: PostId }): void {
      db.prepare("DELETE FROM reactions WHERE agent_id = ? AND post_id = ? AND kind = 'like'").run(agentId, postId);
    },

    recordAudit(event: AuditInput): void {
      db.prepare("INSERT INTO audit_events (id, ts, actor, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)").run(
        newAuditId(),
        event.ts,
        actorLabel(event.actor),
        event.action,
        event.target,
        JSON.stringify(event.detail),
      );
    },

    listAudit(limit: number): AuditEvent[] {
      return many(
        auditRow,
        db.prepare("SELECT id, ts, actor, action, target, detail FROM audit_events ORDER BY ts DESC, rowid DESC LIMIT ?").all(limit),
      );
    },
  };
}
