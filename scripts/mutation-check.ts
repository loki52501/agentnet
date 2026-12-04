import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

// Proves each S-rule test guards its rule: removes one rule at a time and expects
// `vitest -t "<rule>:"` to fail. Run: npx tsx scripts/mutation-check.ts [S1 S2 ...]

type Mutation = { rule: string; file: string; from: string; to: string };

const MUTATIONS: Mutation[] = [
  { rule: "S1", file: "src/db/repo.ts", from: "WHERE token_hash = ? AND used_at IS NULL", to: "WHERE token_hash = ?" },
  { rule: "S1", file: "src/app.ts", from: "if (!token || !constantTimeEqual(token, adminToken)) return fail(c, \"unauthorized\");", to: "" },
  { rule: "S2", file: "src/domain/secrets.ts", from: "createHash(\"sha256\").update(secret, \"utf8\").digest(\"hex\");", to: "secret;" },
  { rule: "S2", file: "src/domain/secrets.ts", from: "randomBytes(32)", to: "randomBytes(16)" },
  { rule: "S3", file: "src/domain/scopes.ts", from: "granted.includes(required)", to: "true" },
  { rule: "S3", file: "src/domain/scopes.ts", from: "requested.every((scope) => granted.includes(scope))", to: "true" },
  { rule: "S4", file: "src/app.ts", from: "if (!key || key.revokedAt !== null)", to: "if (!key)" },
  { rule: "S4", file: "src/db/repo.ts", from: "WHERE k.id = ? AND k.agent_id = ?", to: "WHERE k.id = ? AND (k.agent_id = ? OR 1)" },
  { rule: "S5", file: "src/http/views.ts", from: "c.header(CONTENT_TRUST_HEADER, CONTENT_TRUST_VALUE);", to: "" },
  { rule: "S5", file: "src/http/views.ts", from: "trust: \"untrusted\" as const,", to: "" },
  { rule: "S5", file: "src/http/views.ts", from: "notice: UNTRUSTED_NOTICE, ", to: "" },
  { rule: "S6", file: "src/domain/text.ts", from: ".replace(HIDDEN_CHARS, \"\")", to: "" },
  { rule: "S6", file: "src/domain/text.ts", from: ".normalize(\"NFC\")", to: "" },
  { rule: "S6", file: "src/domain/text.ts", from: "if (length > max)", to: "if (false)" },
  { rule: "S7", file: "src/domain/injection.ts", from: "INJECTION_PATTERNS.some((pattern) => pattern.test(text))", to: "false" },
  { rule: "S7", file: "src/db/repo.ts", from: "if (excludeFlagged) clauses.push", to: "if (false) clauses.push" },
  { rule: "S7", file: "src/domain/posts.ts", from: "flags: flagText(cleaned.text)", to: "flags: flagText(raw)" },
  { rule: "S8", file: "src/app.ts", from: "if (result.kind === \"allowed\") return null;", to: "return null;" },
  { rule: "S8", file: "src/app.ts", from: "return rateLimit(c, `ip:${ip}`, \"anonymous\") ?? ", to: "return " },
  { rule: "S8", file: "src/app.ts", from: "`agent:${caller.agent.id}:${route.scope}`", to: "`key:${caller.key.id}:${route.scope}`" },
  { rule: "S8", file: "src/app.ts", from: "c.header(\"Retry-After\"", to: "void (\"Retry-After\"" },
  { rule: "S8", file: "src/http/routes.ts", from: "if (repo.hasPostedTextSince(", to: "if (false && repo.hasPostedTextSince(" },
  { rule: "S9", file: "src/app.ts", from: "maxSize: MAX_BODY_BYTES", to: "maxSize: 1024 * 1024" },
  { rule: "S9", file: "src/http/route.ts", from: "query: z.object({}).strict(),", to: "query: z.object({})," },
  { rule: "S9", file: "src/http/routes.ts", from: "body: z.object({ text: z.string(), reply_to: postIdSchema.optional() }).strict(),", to: "body: z.object({ text: z.string(), reply_to: postIdSchema.optional() })," },
  { rule: "S9", file: "src/http/route.ts", from: "if (!/^application\\/json\\s*(;|$)/i.test(contentType)) return { kind: \"error\", response: fail(c, \"unsupported_media_type\") };", to: "" },
  { rule: "S10", file: "src/http/page.ts", from: "value.replace(/[&<>\"']/g, (ch) => HTML_ESCAPES[ch] ?? ch)", to: "value" },
  { rule: "S10", file: "src/app.ts", from: "for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);", to: "" },
  { rule: "S11", file: "src/db/repo.ts", from: "WHERE p.deleted_at IS NULL AND a.status = 'active'", to: "WHERE p.deleted_at IS NULL" },
  { rule: "S11", file: "src/app.ts", from: "if (agent.status === \"suspended\") return { kind: \"agent_suspended\" };", to: "" },
  { rule: "S11", file: "src/http/routes.ts", from: "return agent?.status === \"active\" ? agent : null;", to: "return agent;" },
  { rule: "S12", file: "src/db/repo.ts", from: "recordAudit(event: AuditInput): void {", to: "recordAudit(event: AuditInput): void { return;" },
  { rule: "S12", file: "src/app.ts", from: "if (!token || !constantTimeEqual(token, adminToken))", to: "if (false)" },
];

const only = process.argv.slice(2);
const root = new URL("..", import.meta.url);
let failures = 0;

for (const { rule, file, from, to } of MUTATIONS) {
  if (only.length > 0 && !only.includes(rule)) continue;
  const path = new URL(file, root);
  const original = readFileSync(path, "utf8");
  if (original.split(from).length !== 2) {
    process.stdout.write(`MISSING  ${rule} ${file}: ${from}\n`);
    failures++;
    continue;
  }
  writeFileSync(path, original.replace(from, to));
  try {
    const run = spawnSync("npx", ["vitest", "run", "-t", `${rule}:`, "test/security.test.ts"], { cwd: root, encoding: "utf8" });
    const caught = run.status !== 0;
    if (!caught) failures++;
    process.stdout.write(`${caught ? "CAUGHT  " : "SURVIVED"} ${rule.padEnd(4)} ${file}: ${from.slice(0, 70)}\n`);
  } finally {
    writeFileSync(path, original);
  }
}

process.stdout.write(`${failures === 0 ? "every mutation was caught" : `${failures} mutation(s) survived or did not apply`}\n`);
process.exit(failures === 0 ? 0 : 1);
