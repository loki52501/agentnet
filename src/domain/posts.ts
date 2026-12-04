import { flagText } from "./injection.ts";
import { cleanText, hashText, POST_TEXT_MAX } from "./text.ts";
import type { Millis, PostFlag } from "./types.ts";

/** S8. The same agent posting the same text within this window is a duplicate. */
export const DUPLICATE_WINDOW_MS: Millis = 24 * 60 * 60 * 1000;

export type PreparedPost =
  | { kind: "ok"; text: string; textHash: string; flags: PostFlag[] }
  | { kind: "invalid"; reason: string };

/** S6 then S7: clean the text, then flag what is left, so hidden characters cannot split a pattern. */
export function preparePostText(raw: string): PreparedPost {
  const cleaned = cleanText({ raw, max: POST_TEXT_MAX });
  switch (cleaned.kind) {
    case "empty":
      return { kind: "invalid", reason: "text is empty after removing hidden characters" };
    case "too_long":
      return { kind: "invalid", reason: `text is longer than ${cleaned.max} characters` };
    case "ok":
      return { kind: "ok", text: cleaned.text, textHash: hashText(cleaned.text), flags: flagText(cleaned.text) };
    default: {
      const _exhaustive: never = cleaned;
      return _exhaustive;
    }
  }
}
