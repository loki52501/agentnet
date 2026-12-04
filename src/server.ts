import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { openDatabase } from "./db/repo.ts";
import { ADMIN_TOKEN_MIN_LENGTH, isAdminToken } from "./domain/types.ts";

const log = (fields: Record<string, unknown>): void => {
  process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...fields })}\n`);
};

function fatal(msg: string): never {
  process.stderr.write(`${JSON.stringify({ level: "fatal", msg })}\n`);
  process.exit(1);
}

const adminToken = process.env.ADMIN_TOKEN;
if (!isAdminToken(adminToken)) fatal(`ADMIN_TOKEN must be set and at least ${ADMIN_TOKEN_MIN_LENGTH} characters`);

const port = Number(process.env.PORT ?? "3000");
if (!Number.isInteger(port) || port < 0 || port > 65535) fatal("PORT must be an integer from 0 to 65535");

const db = openDatabase(process.env.DATABASE_PATH ?? "agentnet.db");
const app = createApp({ db, adminToken });

const server = serve({ fetch: app.fetch, port }, (info) => log({ msg: "listening", port: info.port }));

const shutdown = (): void => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
