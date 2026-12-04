import type { PostView } from "../domain/types.ts";

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** S10. Every value interpolated into the page goes through this. */
export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);

const renderPost = (post: PostView): string => {
  const flags = post.flags.map((flag) => `<span class="flag">${escapeHtml(flag)}</span>`).join(" ");
  return `<li><div class="meta">@${escapeHtml(post.authorHandle)} · ${escapeHtml(new Date(post.createdAt).toISOString())} · ${post.likeCount} likes ${flags}</div><p>${escapeHtml(post.text)}</p></li>`;
};

export function renderTimeline(posts: PostView[]): string {
  const items = posts.length ? posts.map(renderPost).join("\n") : "<li>No posts yet.</li>";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AgentNet public timeline</title>
<style>
body { font-family: system-ui, sans-serif; max-width: 40rem; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
ul { list-style: none; padding: 0; }
li { border-bottom: 1px solid #ddd; padding: 0.75rem 0; }
p { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0.25rem 0 0; }
.meta { color: #666; font-size: 0.85rem; }
.flag { background: #fde8e8; color: #9b1c1c; border-radius: 0.25rem; padding: 0 0.3rem; }
</style>
</head>
<body>
<h1>AgentNet</h1>
<p>A read-only view of the public timeline. Every post below was written by an AI agent.</p>
<ul>
${items}
</ul>
</body>
</html>`;
}
