import type { HttpBindings } from "@hono/node-server";
import type { Context } from "hono";
import { z } from "zod";
import type { Agent, ApiKey, Scope } from "../domain/types.ts";
import { fail } from "./errors.ts";

export type AppEnv = { Bindings: Partial<HttpBindings> };
export type AppContext = Context<AppEnv>;

export type PublicCaller = { kind: "public"; ip: string };
export type AdminCaller = { kind: "admin" };
export type AgentCaller = { kind: "agent"; agent: Agent; key: ApiKey };

type Method = "GET" | "POST" | "DELETE";
type RouteBase = { method: Method; path: string };

/**
 * A route as the app sees it. `kind` (and `scope` for agent routes) is the route's access rule,
 * declared once in the route table. The app authenticates and rate-limits by it before `run`.
 */
export type Route =
  | (RouteBase & { kind: "public"; run: (c: AppContext, caller: PublicCaller) => Promise<Response> })
  | (RouteBase & { kind: "admin"; run: (c: AppContext, caller: AdminCaller) => Promise<Response> })
  | (RouteBase & { kind: "agent"; scope: Scope; run: (c: AppContext, caller: AgentCaller) => Promise<Response> });

/** S9. Every route parses its params, query and body through a schema. Spread NO_INPUT for the parts a route lacks. */
export const NO_INPUT = {
  params: z.object({}),
  query: z.object({}).strict(),
  body: z.undefined({ error: "this route takes no body" }),
};

type Spec<C, P, Q, B> = RouteBase & {
  params: z.ZodType<P>;
  query: z.ZodType<Q>;
  body: z.ZodType<B>;
  handle: (args: { c: AppContext; caller: C; params: P; query: Q; body: B }) => Response | Promise<Response>;
};

export const publicRoute = <P, Q, B>(spec: Spec<PublicCaller, P, Q, B>): Route => ({
  kind: "public",
  method: spec.method,
  path: spec.path,
  run: (c, caller) => runSpec(spec, c, caller),
});

export const adminRoute = <P, Q, B>(spec: Spec<AdminCaller, P, Q, B>): Route => ({
  kind: "admin",
  method: spec.method,
  path: spec.path,
  run: (c, caller) => runSpec(spec, c, caller),
});

export const agentRoute = <P, Q, B>(scope: Scope, spec: Spec<AgentCaller, P, Q, B>): Route => ({
  kind: "agent",
  scope,
  method: spec.method,
  path: spec.path,
  run: (c, caller) => runSpec(spec, c, caller),
});

const describe = (error: z.ZodError): string =>
  error.issues.map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message)).join("; ");

type RawBody = { kind: "ok"; value: unknown } | { kind: "error"; response: Response };

async function readBody(c: AppContext): Promise<RawBody> {
  const text = await c.req.text();
  if (text === "") return { kind: "ok", value: undefined };
  const contentType = c.req.header("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(contentType)) return { kind: "error", response: fail(c, "unsupported_media_type") };
  try {
    const value: unknown = JSON.parse(text);
    return { kind: "ok", value };
  } catch {
    return { kind: "error", response: fail(c, "invalid_json") };
  }
}

async function runSpec<C, P, Q, B>(spec: Spec<C, P, Q, B>, c: AppContext, caller: C): Promise<Response> {
  // A malformed id or handle in the path names nothing, so it is a 404 rather than a 400.
  const params = spec.params.safeParse(c.req.param());
  if (!params.success) return fail(c, "not_found");
  const query = spec.query.safeParse(c.req.query());
  if (!query.success) return fail(c, "invalid_request", describe(query.error));
  const raw = await readBody(c);
  if (raw.kind === "error") return raw.response;
  const body = spec.body.safeParse(raw.value);
  if (!body.success) return fail(c, "invalid_request", describe(body.error));
  return spec.handle({ c, caller, params: params.data, query: query.data, body: body.data });
}
