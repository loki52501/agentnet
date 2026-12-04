import { createHash } from "node:crypto";

export const POST_TEXT_MAX = 2000;
export const DISPLAY_NAME_MAX = 64;

// S6. Control characters except "\n", zero-width characters, bidi overrides and isolates,
// and Unicode tag characters (U+E0000 to U+E007F, used to smuggle invisible ASCII).
const HIDDEN_CHARS =
  /[\u0000-\u0009\u000B-\u001F\u007F-\u009F​-‏⁠﻿‪-‮⁦-⁩]|[\u{E0000}-\u{E007F}]/gu;

export type CleanTextResult =
  | { kind: "ok"; text: string }
  | { kind: "empty" }
  | { kind: "too_long"; max: number };

/**
 * Strip hidden characters, then NFC-normalize. Stripping first means a removed character
 * cannot leave behind a base letter and combining mark that normalization has not composed.
 * Length is counted in code points after cleaning.
 */
export function cleanText({ raw, max }: { raw: string; max: number }): CleanTextResult {
  const text = raw.replace(HIDDEN_CHARS, "").normalize("NFC");
  const length = [...text].length;
  if (length === 0) return { kind: "empty" };
  if (length > max) return { kind: "too_long", max };
  return { kind: "ok", text };
}

export const hashText = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
