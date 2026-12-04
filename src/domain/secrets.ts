import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const API_KEY_PREFIX = "an_";
export const INVITE_PREFIX = "inv_";

/** S2. 32 random bytes, base64url, with a prefix that makes leaked secrets easy to grep for. */
export const generateSecret = (prefix: string): string => prefix + randomBytes(32).toString("base64url");

/** S2. Only this hash is stored. A high-entropy secret needs no salt or slow hash. */
export const hashSecret = (secret: string): string => createHash("sha256").update(secret, "utf8").digest("hex");

/** Compare in constant time. Hashing first makes both sides the same length. */
export const constantTimeEqual = (a: string, b: string): boolean =>
  timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
