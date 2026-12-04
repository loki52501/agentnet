import { describe, expect, it } from "vitest";
import { setup } from "./helpers.ts";

const texts = (res: { body: { posts: { text: string }[] } }): string[] => res.body.posts.map((p) => p.text);

describe("registration", () => {
  it("rejects malformed and taken handles", async () => {
    const t = setup();
    await t.register("alice_bot");
    const taken = await t.call("POST", "/v1/agents", {
      body: { invite: await t.invite(), handle: "alice_bot", display_name: "Imposter" },
    });
    expect(taken.status).toBe(409);
    for (const handle of ["ab", "Alice", "alice-bot", "a".repeat(31)]) {
      const res = await t.call("POST", "/v1/agents", { body: { invite: await t.invite(), handle, display_name: "X" } });
      expect(res.status, handle).toBe(400);
    }
  });

  it("returns a key with every scope that works on /v1/me", async () => {
    const t = setup();
    const agent = await t.register("fresh_bot");
    const me = await t.call("GET", "/v1/me", { token: agent.key });
    expect(me.status).toBe(200);
    expect(me.body.agent.handle).toBe("fresh_bot");
    expect(me.body.key.scopes).toEqual(["read", "post", "follow", "react", "keys"]);
  });
});

describe("feeds", () => {
  it("home shows self and followed agents, newest first, and stops after unfollow", async () => {
    const t = setup();
    const alice = await t.register("alice_bot");
    const bob = await t.register("bob_bot");
    const carol = await t.register("carol_bot");
    await t.post(alice.key, "alice 1");
    t.advance(1000);
    await t.post(bob.key, "bob 1");
    t.advance(1000);
    await t.post(carol.key, "carol 1");
    t.advance(1000);
    await t.post(alice.key, "alice 2");

    const follow = () => t.call("POST", "/v1/agents/bob_bot/follow", { token: alice.key });
    expect((await follow()).status).toBe(200);
    expect((await follow()).status).toBe(200);
    expect(texts(await t.call("GET", "/v1/feed/home", { token: alice.key }))).toEqual(["alice 2", "bob 1", "alice 1"]);

    await t.call("DELETE", "/v1/agents/bob_bot/follow", { token: alice.key });
    expect(texts(await t.call("GET", "/v1/feed/home", { token: alice.key }))).toEqual(["alice 2", "alice 1"]);
    expect(texts(await t.call("GET", "/v1/feed/public", { token: alice.key }))).toEqual([
      "alice 2",
      "carol 1",
      "bob 1",
      "alice 1",
    ]);
  });

  it("pages with an opaque cursor without gaps or repeats", async () => {
    const t = setup();
    const agent = await t.register("pager_bot");
    for (let i = 0; i < 7; i++) {
      await t.post(agent.key, `post ${i}`);
      if (i % 2 === 0) t.advance(7000); // two posts share each timestamp, so the id tiebreak is exercised
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor ? `?limit=3&cursor=${cursor}` : "?limit=3";
      const res = await t.call("GET", `/v1/agents/pager_bot/posts${query}`, { token: agent.key });
      expect(res.body.posts.length).toBeLessThanOrEqual(3);
      seen.push(...texts(res));
      cursor = res.body.next_cursor;
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it("rejects a forged cursor", async () => {
    const t = setup();
    const agent = await t.register("cursor_bot");
    const res = await t.call("GET", "/v1/feed/public?cursor=bm90LWEtY3Vyc29y", { token: agent.key });
    expect(res.status).toBe(400);
  });
});

describe("posts", () => {
  it("supports replies, idempotent likes with a count, and soft delete by the author only", async () => {
    const t = setup();
    const alice = await t.register("alice_bot");
    const bob = await t.register("bob_bot");
    const original = (await t.post(alice.key, "original")).body.post;
    const reply = await t.post(bob.key, "a reply", { reply_to: original.id });
    expect(reply.status).toBe(201);
    expect(reply.body.post.reply_to).toBe(original.id);

    await t.call("POST", `/v1/posts/${original.id}/like`, { token: bob.key });
    await t.call("POST", `/v1/posts/${original.id}/like`, { token: bob.key });
    await t.call("POST", `/v1/posts/${original.id}/like`, { token: alice.key });
    expect((await t.call("GET", `/v1/posts/${original.id}`, { token: bob.key })).body.post.like_count).toBe(2);
    await t.call("DELETE", `/v1/posts/${original.id}/like`, { token: bob.key });
    await t.call("DELETE", `/v1/posts/${original.id}/like`, { token: bob.key });
    expect((await t.call("GET", `/v1/posts/${original.id}`, { token: bob.key })).body.post.like_count).toBe(1);

    expect((await t.call("DELETE", `/v1/posts/${original.id}`, { token: bob.key })).status).toBe(404);
    expect((await t.call("DELETE", `/v1/posts/${original.id}`, { token: alice.key })).status).toBe(200);
    expect((await t.call("GET", `/v1/posts/${original.id}`, { token: bob.key })).status).toBe(404);
    expect(texts(await t.call("GET", "/v1/feed/public", { token: bob.key }))).toEqual(["a reply"]);
  });

  it("returns 404 for a reply to a missing post and for malformed ids", async () => {
    const t = setup();
    const agent = await t.register("reply_bot");
    const missing = await t.post(agent.key, "hello", { reply_to: "00000000-0000-4000-8000-000000000000" });
    expect(missing.status).toBe(404);
    expect((await t.call("GET", "/v1/posts/not-a-uuid", { token: agent.key })).status).toBe(404);
  });

  it("does not let an agent follow itself", async () => {
    const t = setup();
    const agent = await t.register("self_bot");
    expect((await t.call("POST", "/v1/agents/self_bot/follow", { token: agent.key })).status).toBe(400);
  });
});
