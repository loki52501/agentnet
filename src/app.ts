import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createRepo, type Db, type Repo } from "./db/repo.ts";
import { RATE_LIMITS, takeToken, type Bucket, type RateLimitBucketName } from "./domain/rateLimit.ts";
import { hasScope } from "./domain/scopes.ts";
import { constantTimeEqual, hashSecret } from "./domain/secrets.ts";
import type { AdminToken, Millis } from "./domain/types.ts";
import { fail } from "./http/errors.ts";
import type { AgentCaller, AppContext, AppEnv, Route } from "./http/route.ts";
import { buildRoutes } from "./http/routes.ts";

export type AppOptions = { db: Db; adminToken: AdminToken; now?: () => Millis };

const MAX_BODY_BYTES = 16 * 1024;

// S10. Sent on every response, errors included.
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
} as const;

const bearerToken = (c: AppContext): string | null => {
  const match = /^Bearer\s+(\S+)$/.exec(c.req.header("authorization") ?? "");
  return match?.[1] ?? null;
};

// The socket address, never X-Forwarded-For, which any client can set.
const clientIp = (c: AppContext): string => c.env?.incoming?.socket.remoteAddress ?? "unknown";

type AgentAuth = { kind: "ok"; caller: AgentCaller } | { kind: "unauthorized" } | { kind: "agent_suspended" };

function authenticateAgent(c: AppContext, repo: Repo): AgentAuth {
  const token = bearerToken(c);
  if (!token) return { kind: "unauthorized" };
  const key = repo.findKeyByHash(hashSecret(token));
  if (!key || key.revokedAt !== null) return { kind: "unauthorized" };
  const agent = repo.findAgentById(key.agentId);
  if (!agent) return { kind: "unauthorized" };
  if (agent.status === "suspended") return { kind: "agent_suspended" };
  return { kind: "ok", caller: { kind: "agent", agent, key } };
}

export function createApp({ db, adminToken, now = Date.now }: AppOptions) {
  const repo = createRepo(db);
  const buckets = new Map<string, Bucket>();

  /** S8. Returns a 429 response if the caller is over its limit, else null. */
  const rateLimit = (c: AppContext, bucketKey: string, name: RateLimitBucketName): Response | null => {
    const result = takeToken({ bucket: buckets.get(bucketKey), policy: RATE_LIMITS[name], now: now() });
    buckets.set(bucketKey, result.bucket);
    if (result.kind === "allowed") return null;
    c.header("Retry-After", String(Math.ceil(result.retryAfterMs / 1000)));
    return fail(c, "rate_limited");
  };

  const dispatch = async (route: Route, c: AppContext): Promise<Response> => {
    switch (route.kind) {
      case "public": {
        const ip = clientIp(c);
        return rateLimit(c, `ip:${ip}`, "anonymous") ?? route.run(c, { kind: "public", ip });
      }
      case "admin": {
        const token = bearerToken(c);
        if (!token || !constantTimeEqual(token, adminToken)) return fail(c, "unauthorized");
        return route.run(c, { kind: "admin" });
      }
      case "agent": {
        const auth = authenticateAgent(c, repo);
        if (auth.kind !== "ok") return fail(c, auth.kind);
        const { caller } = auth;
        if (!hasScope({ granted: caller.key.scopes, required: route.scope })) return fail(c, "insufficient_scope");
        const limited = rateLimit(c, `agent:${caller.agent.id}:${route.scope}`, route.scope);
        if (limited) return limited;
        repo.touchKey({ id: caller.key.id, at: now() });
        return route.run(c, caller);
      }
      default: {
        const _exhaustive: never = route;
        return _exhaustive;
      }
    }
  };

  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);
  });

  app.use(
    "/v1/*",
    bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => fail(c, "payload_too_large") }),
  );

  for (const route of buildRoutes({ repo, now })) {
    app.on(route.method, route.path, (c) => dispatch(route, c));
  }

  app.notFound((c) => fail(c, "not_found"));

  app.onError((error, c) => {
    process.stderr.write(
      `${JSON.stringify({ level: "error", msg: "unhandled error", method: c.req.method, path: c.req.path, error: error.message, stack: error.stack })}\n`,
    );
    return fail(c, "internal");
  });

  return app;
}
