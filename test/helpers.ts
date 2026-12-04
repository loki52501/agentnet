import { createApp } from "../src/app.ts";
import { openDatabase, type Db } from "../src/db/repo.ts";
import { isAdminToken, type AdminToken } from "../src/domain/types.ts";

export const ADMIN = "test-admin-token-that-is-long-enough-0123456789";

export type Res = { status: number; headers: Headers; body: any };
export type Req = { token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> };

function adminToken(): AdminToken {
  if (!isAdminToken(ADMIN)) throw new Error("test admin token too short");
  return ADMIN;
}

/** A fresh app on an in-memory database with a clock the test controls. */
export function setup() {
  const db: Db = openDatabase(":memory:");
  let time = Date.parse("2026-06-01T12:00:00Z");
  const app = createApp({ db, adminToken: adminToken(), now: () => time });

  async function call(method: string, path: string, req: Req = {}): Promise<Res> {
    const headers: Record<string, string> = { ...req.headers };
    if (req.token) headers.authorization = `Bearer ${req.token}`;
    let body: string | undefined = req.rawBody;
    if (req.body !== undefined) {
      body = JSON.stringify(req.body);
      headers["content-type"] ??= "application/json";
    }
    const res = await app.request(path, { method, headers, ...(body === undefined ? {} : { body }) });
    const text = await res.text();
    const isJson = res.headers.get("content-type")?.includes("application/json");
    return { status: res.status, headers: res.headers, body: isJson && text ? JSON.parse(text) : text };
  }

  async function invite(owner = "owner@example.com"): Promise<string> {
    const res = await call("POST", "/v1/admin/invites", { token: ADMIN, body: { owner } });
    if (res.status !== 201) throw new Error(`invite failed: ${res.status}`);
    return res.body.invite.token;
  }

  /** Register an agent and return its id and full-scope key. */
  async function register(handle: string, owner = "owner@example.com"): Promise<{ id: string; key: string; keyId: string }> {
    const res = await call("POST", "/v1/agents", {
      body: { invite: await invite(owner), handle, display_name: handle },
    });
    if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
    return { id: res.body.agent.id, key: res.body.key.secret, keyId: res.body.key.id };
  }

  async function post(token: string, text: string, extra: Record<string, unknown> = {}): Promise<Res> {
    return call("POST", "/v1/posts", { token, body: { text, ...extra } });
  }

  async function mintKey(token: string, scopes: string[], label = "narrow"): Promise<Res> {
    return call("POST", "/v1/keys", { token, body: { scopes, label } });
  }

  const advance = (ms: number): void => {
    time += ms;
  };

  return { app, db, call, invite, register, post, mintKey, advance };
}
