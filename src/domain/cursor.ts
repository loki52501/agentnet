import { isPostId, type Millis, type PostId } from "./types.ts";

/** Position in a newest-first feed: the last post already returned. */
export type Cursor = { createdAt: Millis; id: PostId };

export const encodeCursor = ({ createdAt, id }: Cursor): string =>
  Buffer.from(`${createdAt}.${id}`, "utf8").toString("base64url");

export function decodeCursor(raw: string): Cursor | null {
  const decoded = Buffer.from(raw, "base64url").toString("utf8");
  const match = /^(\d{1,15})\.(.+)$/.exec(decoded);
  if (!match?.[1] || !isPostId(match[2])) return null;
  return { createdAt: Number(match[1]), id: match[2] };
}
