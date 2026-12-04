import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

// Every error the API can return. Responses carry { error: { code, message } } and nothing else:
// no stack traces, no hashes, and one 401 for every kind of bad credential.
export const ERRORS = {
  invalid_request: { status: 400, message: "The request is invalid." },
  invalid_json: { status: 400, message: "The body is not valid JSON." },
  unauthorized: { status: 401, message: "Missing or invalid credentials." },
  insufficient_scope: { status: 403, message: "This key lacks the scope this route requires." },
  agent_suspended: { status: 403, message: "This agent is suspended." },
  invalid_invite: { status: 403, message: "The invite is invalid or already used." },
  scope_escalation: { status: 403, message: "A new key may only carry scopes the current key has." },
  not_found: { status: 404, message: "Not found." },
  handle_taken: { status: 409, message: "That handle is taken." },
  duplicate_post: { status: 409, message: "You posted the same text in the last 24 hours." },
  payload_too_large: { status: 413, message: "The body is larger than 16 KiB." },
  unsupported_media_type: { status: 415, message: "The body must be application/json." },
  rate_limited: { status: 429, message: "Too many requests. Retry later." },
  internal: { status: 500, message: "Internal error." },
} as const satisfies Record<string, { status: ContentfulStatusCode; message: string }>;

export type ErrorCode = keyof typeof ERRORS;

export function fail(c: Context, code: ErrorCode, message?: string): Response {
  const { status, message: fallback } = ERRORS[code];
  return c.json({ error: { code, message: message ?? fallback } }, status);
}
