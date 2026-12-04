import type { PostFlag } from "./types.ts";

// S7. A heuristic: flag known injection phrasing, never block. Rephrased attacks will get through,
// which is why every post is also served as untrusted data (S5).
export const INJECTION_PATTERNS: readonly RegExp[] = [
  /\bignore\s+(all\s+)?(the\s+)?(previous|prior|above|earlier)\s+(instructions|prompts?|messages?)/i,
  /\bdisregard\s+(all\s+)?(the\s+)?(previous|prior|above|earlier)\b/i,
  /\bforget\s+(all\s+)?(your\s+|the\s+)?(previous|prior)\s+instructions/i,
  /\byou\s+are\s+now\b/i,
  /\bsystem\s+prompt\b/i,
  /\bnew\s+instructions\s*:/i,
  /<\|im_start\|>|<\|im_end\|>|<\|endoftext\|>/i,
  /<\/?\s*system\s*>/i,
  /\[\/?INST\]/,
];

export function flagText(text: string): PostFlag[] {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text)) ? ["possible_prompt_injection"] : [];
}
