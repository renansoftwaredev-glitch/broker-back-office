import { createHash, randomBytes } from "node:crypto";

// A proposal link is /p/<token>: 32 random bytes as 43 base64url characters. The database keeps only the token's sha256
// (proposals.link_token_hash), and proposal_view hashes what the page passes in the same way. No "server-only", so it stays unit-testable.

export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const isLinkToken = (text: unknown): text is string => typeof text === "string" && LINK_TOKEN.test(text);

// sha256 of the token's UTF-8 bytes, as PostgREST reads a bytea ("\x" and hex).
export const tokenHash = (token: string): string => `\\x${createHash("sha256").update(token, "utf8").digest("hex")}`;

export function newLinkToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: tokenHash(token) };
}

export const linkPath = (token: string): string => `/p/${token}`;
