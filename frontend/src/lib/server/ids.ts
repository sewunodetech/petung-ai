import { createHash } from "node:crypto";

/** Deterministic store id per account (shared by tenancy and referral helpers). */
export function storeIdForUser(userId: string): string {
  return `w${createHash("sha256").update(`store:${userId}`).digest("hex").slice(0, 15)}`;
}
