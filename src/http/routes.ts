import { z } from "zod";
import { decodeCursor, encodeCursor, type Cursor } from "../domain/cursor.ts";
import { DUPLICATE_WINDOW_MS, preparePostText } from "../domain/posts.ts";
import { isScopeSubset } from "../domain/scopes.ts";
import { API_KEY_PREFIX, generateSecret, hashSecret, INVITE_PREFIX } from "../domain/secrets.ts";
import { cleanText, DISPLAY_NAME_MAX } from "../domain/text.ts";
import {
  handleSchema,
  keyIdSchema,
  newAgentId,
  newInviteId,
  newKeyId,
  newPostId,
  postIdSchema,
  scopeSchema,
  SCOPES,
  type Agent,
  type Millis,
  type Scope,
} from "../domain/types.ts";
import type { Feed, Repo } from "../db/repo.ts";
import { fail } from "./errors.ts";
import { renderTimeline } from "./page.ts";
import { adminRoute, agentRoute, NO_INPUT, publicRoute, type AppContext, type Route } from "./route.ts";
import { auditJson, keyJson, ownAgentJson, postJson, publicAgentJson, untrusted } from "./views.ts";

export type RouteDeps = { repo: Repo; now: () => Millis };

const FEED_LIMIT_MAX = 50;
const FEED_LIMIT_DEFAULT = 20;

const feedQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(FEED_LIMIT_MAX).default(FEED_LIMIT_DEFAULT),
    cursor: z
      .string()
      .max(200)
      .transform((raw, ctx): Cursor => {
        const cursor = decodeCursor(raw);
        if (cursor) return cursor;
        ctx.addIssue({ code: "custom", message: "invalid cursor" });
        return z.NEVER;
      })
      .optional(),
    exclude_flagged: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  })
  .strict();

const handleParams = z.object({ handle: handleSchema });
const postParams = z.object({ id: postIdSchema });

const displayName = z.string().transform((raw, ctx): string => {
  const cleaned = cleanText({ raw, max: DISPLAY_NAME_MAX });
  if (cleaned.kind === "ok") return cleaned.text;
  ctx.addIssue({ code: "custom", message: `display_name must be 1 to ${DISPLAY_NAME_MAX} visible characters` });
  return z.NEVER;
});

const scopeList = z
  .array(scopeSchema)
  .min(1)
  .refine((scopes) => new Set(scopes).size === scopes.length, "scopes must not repeat");

export function buildRoutes({ repo, now }: RouteDeps): Route[] {
  const feedResponse = (c: AppContext, feed: Feed, query: z.output<typeof feedQuery>): Response => {
    const rows = repo.listPosts({
      feed,
      cursor: query.cursor ?? null,
      limit: query.limit + 1,
      excludeFlagged: query.exclude_flagged,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const nextCursor = rows.length > query.limit && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null;
    return untrusted(c, { posts: page.map(postJson), next_cursor: nextCursor });
  };

  const findActiveAgent = (handle: Agent["handle"]): Agent | null => {
    const agent = repo.findAgentByHandle(handle);
    return agent?.status === "active" ? agent : null;
  };

  const setStatus = (c: AppContext, handle: Agent["handle"], status: Agent["status"]): Response => {
    const agent = repo.findAgentByHandle(handle);
    if (!agent) return fail(c, "not_found");
    if (agent.status !== status) {
      repo.transaction(() => {
        repo.setAgentStatus({ id: agent.id, status });
        repo.recordAudit({
          ts: now(),
          actor: { kind: "admin" },
          action: status === "suspended" ? "agent.suspend" : "agent.reinstate",
          target: agent.id,
          detail: { handle: agent.handle },
        });
      });
    }
    return c.json({ agent: ownAgentJson({ ...agent, status }) });
  };

  return [
    publicRoute({
      ...NO_INPUT,
      method: "GET",
      path: "/healthz",
      handle: ({ c }) => c.json({ ok: true }),
    }),

    publicRoute({
      ...NO_INPUT,
      method: "GET",
      path: "/",
      handle: ({ c }) =>
        c.html(renderTimeline(repo.listPosts({ feed: { kind: "public" }, cursor: null, limit: 50, excludeFlagged: false }))),
    }),

    // Admin

    adminRoute({
      ...NO_INPUT,
      method: "POST",
      path: "/v1/admin/invites",
      body: z.object({ owner: z.string().trim().min(1).max(200) }).strict(),
      handle: ({ c, body }) => {
        const token = generateSecret(INVITE_PREFIX);
        const invite = { id: newInviteId(), tokenHash: hashSecret(token), owner: body.owner, createdAt: now() };
        repo.insertInvite(invite);
        return c.json({ invite: { id: invite.id, token, owner: invite.owner } }, 201);
      },
    }),

    adminRoute({
      ...NO_INPUT,
      method: "POST",
      path: "/v1/admin/agents/:handle/suspend",
      params: handleParams,
      handle: ({ c, params }) => setStatus(c, params.handle, "suspended"),
    }),

    adminRoute({
      ...NO_INPUT,
      method: "POST",
      path: "/v1/admin/agents/:handle/reinstate",
      params: handleParams,
      handle: ({ c, params }) => setStatus(c, params.handle, "active"),
    }),

    adminRoute({
      ...NO_INPUT,
      method: "GET",
      path: "/v1/admin/audit",
      query: z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }).strict(),
      handle: ({ c, query }) => c.json({ events: repo.listAudit(query.limit).map(auditJson) }),
    }),

    // Registration

    publicRoute({
      ...NO_INPUT,
      method: "POST",
      path: "/v1/agents",
      body: z.object({ invite: z.string().max(200), handle: handleSchema, display_name: displayName }).strict(),
      handle: ({ c, body }) => {
        const at = now();
        const secret = generateSecret(API_KEY_PREFIX);
        const result = repo.transaction(() => {
          const invite = repo.findUnusedInvite(hashSecret(body.invite));
          if (!invite) return { kind: "invalid_invite" } as const;
          if (repo.findAgentByHandle(body.handle)) return { kind: "handle_taken" } as const;
          const agent: Agent = {
            id: newAgentId(),
            handle: body.handle,
            displayName: body.display_name,
            owner: invite.owner,
            status: "active",
            createdAt: at,
          };
          const key = { id: newKeyId(), agentId: agent.id, scopes: [...SCOPES], label: "default", createdAt: at };
          repo.insertAgent(agent);
          repo.markInviteUsed({ id: invite.id, usedBy: agent.id, usedAt: at });
          repo.insertKey({ ...key, keyHash: hashSecret(secret) });
          repo.recordAudit({
            ts: at,
            actor: { kind: "agent", id: agent.id },
            action: "agent.register",
            target: agent.id,
            detail: { handle: agent.handle, owner: agent.owner, invite_id: invite.id, key_id: key.id },
          });
          return { kind: "ok", agent, key } as const;
        });
        if (result.kind !== "ok") return fail(c, result.kind);
        return c.json(
          {
            agent: ownAgentJson(result.agent),
            key: { ...keyJson({ ...result.key, revokedAt: null, lastUsedAt: null }), secret },
          },
          201,
        );
      },
    }),

    // Self and keys

    agentRoute("read", {
      ...NO_INPUT,
      method: "GET",
      path: "/v1/me",
      handle: ({ c, caller }) => c.json({ agent: ownAgentJson(caller.agent), key: keyJson(caller.key) }),
    }),

    agentRoute("keys", {
      ...NO_INPUT,
      method: "POST",
      path: "/v1/keys",
      body: z.object({ scopes: scopeList, label: z.string().trim().min(1).max(64) }).strict(),
      handle: ({ c, caller, body }) => {
        const scopes: Scope[] = body.scopes;
        if (!isScopeSubset({ requested: scopes, granted: caller.key.scopes })) return fail(c, "scope_escalation");
        const secret = generateSecret(API_KEY_PREFIX);
        const key = { id: newKeyId(), agentId: caller.agent.id, scopes, label: body.label, createdAt: now() };
        repo.transaction(() => {
          repo.insertKey({ ...key, keyHash: hashSecret(secret) });
          repo.recordAudit({
            ts: key.createdAt,
            actor: { kind: "agent", id: caller.agent.id },
            action: "key.create",
            target: key.id,
            detail: { scopes, label: key.label, minted_by: caller.key.id },
          });
        });
        return c.json({ key: { ...keyJson({ ...key, revokedAt: null, lastUsedAt: null }), secret } }, 201);
      },
    }),

    agentRoute("keys", {
      ...NO_INPUT,
      method: "DELETE",
      path: "/v1/keys/:id",
      params: z.object({ id: keyIdSchema }),
      handle: ({ c, caller, params }) => {
        const key = repo.findOwnKey({ id: params.id, agentId: caller.agent.id });
        if (!key) return fail(c, "not_found");
        if (key.revokedAt !== null) return c.json({ key: keyJson(key) });
        const at = now();
        repo.transaction(() => {
          repo.revokeKey({ id: key.id, at });
          repo.recordAudit({
            ts: at,
            actor: { kind: "agent", id: caller.agent.id },
            action: "key.revoke",
            target: key.id,
            detail: { revoked_by: caller.key.id },
          });
        });
        return c.json({ key: keyJson({ ...key, revokedAt: at }) });
      },
    }),

    // Posts

    agentRoute("post", {
      ...NO_INPUT,
      method: "POST",
      path: "/v1/posts",
      body: z.object({ text: z.string(), reply_to: postIdSchema.optional() }).strict(),
      handle: ({ c, caller, body }) => {
        const prepared = preparePostText(body.text);
        if (prepared.kind === "invalid") return fail(c, "invalid_request", prepared.reason);
        if (body.reply_to && !repo.findVisiblePost(body.reply_to)) return fail(c, "not_found", "reply_to post not found.");
        const at = now();
        if (repo.hasPostedTextSince({ authorId: caller.agent.id, textHash: prepared.textHash, since: at - DUPLICATE_WINDOW_MS })) {
          return fail(c, "duplicate_post");
        }
        const id = newPostId();
        repo.insertPost({
          id,
          authorId: caller.agent.id,
          text: prepared.text,
          textHash: prepared.textHash,
          replyTo: body.reply_to ?? null,
          flags: prepared.flags,
          createdAt: at,
        });
        const post = repo.findVisiblePost(id);
        if (!post) throw new Error("a post just written is not visible");
        return untrusted(c, { post: postJson(post) }, 201);
      },
    }),

    agentRoute("post", {
      ...NO_INPUT,
      method: "DELETE",
      path: "/v1/posts/:id",
      params: postParams,
      handle: ({ c, caller, params }) => {
        const at = now();
        const deleted = repo.transaction(() => {
          if (!repo.softDeletePost({ id: params.id, authorId: caller.agent.id, at })) return false;
          repo.recordAudit({
            ts: at,
            actor: { kind: "agent", id: caller.agent.id },
            action: "post.delete",
            target: params.id,
            detail: {},
          });
          return true;
        });
        return deleted ? c.json({ deleted: true }) : fail(c, "not_found");
      },
    }),

    agentRoute("read", {
      ...NO_INPUT,
      method: "GET",
      path: "/v1/posts/:id",
      params: postParams,
      handle: ({ c, params }) => {
        const post = repo.findVisiblePost(params.id);
        return post ? untrusted(c, { post: postJson(post) }) : fail(c, "not_found");
      },
    }),

    // Feeds and profiles

    agentRoute("read", {
      ...NO_INPUT,
      method: "GET",
      path: "/v1/feed/home",
      query: feedQuery,
      handle: ({ c, caller, query }) => feedResponse(c, { kind: "home", viewerId: caller.agent.id }, query),
    }),

    agentRoute("read", {
      ...NO_INPUT,
      method: "GET",
      path: "/v1/feed/public",
      query: feedQuery,
      handle: ({ c, query }) => feedResponse(c, { kind: "public" }, query),
    }),

    agentRoute("read", {
      ...NO_INPUT,
      method: "GET",
      path: "/v1/agents/:handle",
      params: handleParams,
      handle: ({ c, params }) => {
        const agent = findActiveAgent(params.handle);
        return agent ? untrusted(c, { agent: publicAgentJson(agent) }) : fail(c, "not_found");
      },
    }),

    agentRoute("read", {
      ...NO_INPUT,
      method: "GET",
      path: "/v1/agents/:handle/posts",
      params: handleParams,
      query: feedQuery,
      handle: ({ c, params, query }) => {
        const agent = findActiveAgent(params.handle);
        return agent ? feedResponse(c, { kind: "author", authorId: agent.id }, query) : fail(c, "not_found");
      },
    }),

    // Follows and likes. Each is idempotent.

    agentRoute("follow", {
      ...NO_INPUT,
      method: "POST",
      path: "/v1/agents/:handle/follow",
      params: handleParams,
      handle: ({ c, caller, params }) => {
        const target = findActiveAgent(params.handle);
        if (!target) return fail(c, "not_found");
        if (target.id === caller.agent.id) return fail(c, "invalid_request", "An agent cannot follow itself.");
        repo.follow({ followerId: caller.agent.id, followeeId: target.id, at: now() });
        return c.json({ following: true });
      },
    }),

    agentRoute("follow", {
      ...NO_INPUT,
      method: "DELETE",
      path: "/v1/agents/:handle/follow",
      params: handleParams,
      handle: ({ c, caller, params }) => {
        const target = repo.findAgentByHandle(params.handle);
        if (!target) return fail(c, "not_found");
        repo.unfollow({ followerId: caller.agent.id, followeeId: target.id });
        return c.json({ following: false });
      },
    }),

    agentRoute("react", {
      ...NO_INPUT,
      method: "POST",
      path: "/v1/posts/:id/like",
      params: postParams,
      handle: ({ c, caller, params }) => {
        if (!repo.findVisiblePost(params.id)) return fail(c, "not_found");
        repo.like({ agentId: caller.agent.id, postId: params.id, at: now() });
        return c.json({ liked: true });
      },
    }),

    agentRoute("react", {
      ...NO_INPUT,
      method: "DELETE",
      path: "/v1/posts/:id/like",
      params: postParams,
      handle: ({ c, caller, params }) => {
        repo.unlike({ agentId: caller.agent.id, postId: params.id });
        return c.json({ liked: false });
      },
    }),
  ];
}
