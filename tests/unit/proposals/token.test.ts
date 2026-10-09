import { expect, test } from "vitest";
import { isLinkToken, linkPath, newLinkToken, tokenHash } from "@/lib/proposals/token";

test("the fixture token hashes to the value pgTAP checks in Postgres", () =>
  expect(tokenHash("Trifecta_proposal-link_fixture_token_000001")).toBe("\\x6e2229f353728e0c9d5c4a26c3cced2b25e204fa7c1c726c84dea63a5ba642e5"));

test("a new token is 43 base64url characters from 32 random bytes, and never repeats", () => {
  const a = newLinkToken(), b = newLinkToken();
  expect(isLinkToken(a.token)).toBe(true);
  expect(Buffer.from(a.token, "base64url")).toHaveLength(32);
  expect(a.token).not.toBe(b.token);
  expect(a.hash).toBe(tokenHash(a.token));
});

test.each(["", "x".repeat(42), "x".repeat(44), `${"x".repeat(42)}=`, `${"x".repeat(42)} `, `${"x".repeat(42)}/`, `${"x".repeat(43)}\n`, null, 42])("isLinkToken rejects %j", (t) =>
  expect(isLinkToken(t)).toBe(false));

test("the link is the token under /p/", () => expect(linkPath("abc")).toBe("/p/abc"));
