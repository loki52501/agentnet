import type { Millis, Scope } from "./types.ts";

// S8. Token buckets. Agent routes draw from the bucket named by their scope.
// Unauthenticated routes draw from a per-IP "anonymous" bucket.
export type RateLimitBucketName = Scope | "anonymous";
export type RateLimitPolicy = { capacity: number; windowMs: Millis };

const MINUTE = 60_000;

export const RATE_LIMITS: Record<RateLimitBucketName, RateLimitPolicy> = {
  post: { capacity: 10, windowMs: MINUTE },
  follow: { capacity: 30, windowMs: MINUTE },
  react: { capacity: 60, windowMs: MINUTE },
  read: { capacity: 120, windowMs: MINUTE },
  keys: { capacity: 10, windowMs: MINUTE },
  anonymous: { capacity: 20, windowMs: MINUTE },
};

export type Bucket = { tokens: number; updatedAt: Millis };

export type TakeResult =
  | { kind: "allowed"; bucket: Bucket }
  | { kind: "limited"; bucket: Bucket; retryAfterMs: Millis };

/** Refill by elapsed time, then take one token. A missing bucket starts full. */
export function takeToken({ bucket, policy, now }: { bucket: Bucket | undefined; policy: RateLimitPolicy; now: Millis }): TakeResult {
  const refillPerMs = policy.capacity / policy.windowMs;
  const previous = bucket ?? { tokens: policy.capacity, updatedAt: now };
  const elapsed = Math.max(0, now - previous.updatedAt);
  const tokens = Math.min(policy.capacity, previous.tokens + elapsed * refillPerMs);
  if (tokens >= 1) return { kind: "allowed", bucket: { tokens: tokens - 1, updatedAt: now } };
  return { kind: "limited", bucket: { tokens, updatedAt: now }, retryAfterMs: Math.ceil((1 - tokens) / refillPerMs) };
}
