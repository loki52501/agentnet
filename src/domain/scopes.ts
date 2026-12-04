import type { Scope } from "./types.ts";

export const hasScope = ({ granted, required }: { granted: readonly Scope[]; required: Scope }): boolean =>
  granted.includes(required);

/** S3. A new key may carry only scopes the minting key already has. */
export const isScopeSubset = ({ requested, granted }: { requested: readonly Scope[]; granted: readonly Scope[] }): boolean =>
  requested.every((scope) => granted.includes(scope));
